import {
  Activity,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserX,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Modal } from '../Modal';
import { ConfirmActionModal } from './ConfirmActionModal';
import {
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_META,
  countEnabledPermissions,
  sanitizePermissions,
} from '../../lib/staffConfig';
import {
  createOrAuthorizeStaff,
  fetchStaffAuditLogs,
  fetchStaffList,
  revokeStaffMember,
  toggleStaffStatus,
  updateStaffMember,
  type AuditActor,
} from '../../lib/staffService';
import type {
  AssignableStaffRole,
  StaffAuditLog,
  StaffMember,
  StaffPermissionKey,
  StaffPermissions,
} from '../../lib/types';
import { formatTimestampDateTime } from '../../lib/utils';

const PERMISSION_GROUPS = [
  'Students & Academics',
  'Fees & Payments',
  'Administration',
] as const;

export function StaffManagementSection({
  owner,
  isOwner,
  onToast,
}: {
  owner: AuditActor;
  isOwner: boolean;
  onToast: (msg: string) => void;
}) {
  const [tab, setTab] = useState<'staff' | 'logs'>('staff');
  const [loading, setLoading] = useState(true);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [auditLogs, setAuditLogs] = useState<StaffAuditLog[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  // Add modal
  const [addOpen, setAddOpen] = useState(false);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const [addForm, setAddForm] = useState<{
    fullName: string;
    email: string;
    role: AssignableStaffRole;
    status: 'active' | 'inactive';
    initialPassword: string;
    permissions: StaffPermissions;
  }>({
    fullName: '',
    email: '',
    role: 'receptionist',
    status: 'active',
    initialPassword: '',
    permissions: { ...DEFAULT_ROLE_PERMISSIONS.receptionist },
  });

  // Edit modal
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<AssignableStaffRole>('receptionist');
  const [editStatus, setEditStatus] = useState<'active' | 'inactive'>('active');
  const [editPerms, setEditPerms] = useState<StaffPermissions>({ ...DEFAULT_ROLE_PERMISSIONS.receptionist });
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');

  // Revoke confirmation modal
  const [revokeTarget, setRevokeTarget] = useState<StaffMember | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);

  // Filters
  const [staffSearch, setStaffSearch] = useState('');
  const [logSearch, setLogSearch] = useState('');
  const [logActorFilter, setLogActorFilter] = useState('ALL');

  const loadData = useCallback(async () => {
    if (!isOwner) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const [list, logs] = await Promise.all([fetchStaffList(), fetchStaffAuditLogs()]);
      setStaffList(list);
      setAuditLogs(logs);
    } catch (err) {
      console.error(err);
      setErrorMsg('Could not load staff records or audit logs. Please refresh.');
    } finally {
      setLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q)
    );
  }, [staffList, staffSearch]);

  const uniqueLogActors = useMemo(() => {
    const set = new Set<string>();
    auditLogs.forEach((l) => {
      if (l.actorEmail) set.add(l.actorEmail);
    });
    return Array.from(set).sort();
  }, [auditLogs]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return auditLogs.filter((l) => {
      if (logActorFilter !== 'ALL' && l.actorEmail !== logActorFilter) return false;
      if (!q) return true;
      return (
        l.actorName.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, logActorFilter, logSearch]);

  if (!isOwner) {
    return (
      <div className="bg-red-50 border border-red-200 rounded-xl p-8 text-center">
        <ShieldAlert className="w-8 h-8 text-red-700 mx-auto mb-2" />
        <h2 className="font-display text-lg font-bold text-red-900">Owner Access Required</h2>
        <p className="mt-1 text-sm text-red-800">
          Only the Super Admin (Owner) can view or manage staff accounts and activity logs.
        </p>
      </div>
    );
  }

  const openAddModal = () => {
    setAddError('');
    setAddForm({
      fullName: '',
      email: '',
      role: 'receptionist',
      status: 'active',
      initialPassword: '',
      permissions: { ...DEFAULT_ROLE_PERMISSIONS.receptionist },
    });
    setAddOpen(true);
  };

  const handleAddRoleChange = (nextRole: AssignableStaffRole) => {
    setAddForm((prev) => ({
      ...prev,
      role: nextRole,
      permissions: { ...DEFAULT_ROLE_PERMISSIONS[nextRole] },
    }));
  };

  const toggleAddPerm = (key: StaffPermissionKey) => {
    setAddForm((prev) => ({
      ...prev,
      permissions: { ...prev.permissions, [key]: !prev.permissions[key] },
    }));
  };

  const handleCreateStaff = async (e: FormEvent) => {
    e.preventDefault();
    setAddError('');
    setAddBusy(true);
    try {
      const res = await createOrAuthorizeStaff({
        owner,
        fullName: addForm.fullName,
        email: addForm.email,
        role: addForm.role,
        permissions: addForm.permissions,
        status: addForm.status,
        initialPassword: addForm.initialPassword.trim() || undefined,
      });
      setAddOpen(false);
      onToast(`Staff member added.${res.authNote}`);
      await loadData();
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'Unable to authorize staff member.');
    } finally {
      setAddBusy(false);
    }
  };

  const openEditModal = (s: StaffMember) => {
    setEditing(s);
    setEditName(s.fullName);
    setEditRole(s.role);
    setEditStatus(s.status);
    setEditPerms(sanitizePermissions(s.permissions));
    setEditError('');
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditError('');
    setEditBusy(true);
    try {
      await updateStaffMember({
        owner,
        staff: editing,
        fullName: editName,
        role: editRole,
        permissions: editPerms,
        status: editStatus,
      });
      setEditing(null);
      onToast(`Permissions and role updated for ${editName.trim()}.`);
      await loadData();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to save staff changes.');
    } finally {
      setEditBusy(false);
    }
  };

  const handleToggleStatus = async (s: StaffMember) => {
    const nextStatus = s.status === 'active' ? 'inactive' : 'active';
    setStatusBusyId(s.id);
    try {
      await toggleStaffStatus({ owner, staff: s, nextStatus });
      onToast(
        nextStatus === 'active'
          ? `${s.fullName}'s access has been reactivated.`
          : `${s.fullName} has been deactivated and their access revoked immediately.`
      );
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update staff status.');
    } finally {
      setStatusBusyId(null);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setRevokeBusy(true);
    try {
      await revokeStaffMember({ owner, staff: revokeTarget });
      onToast(`Access permanently revoked for ${revokeTarget.fullName}.`);
      setRevokeTarget(null);
      await loadData();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to revoke staff account.');
    } finally {
      setRevokeBusy(false);
    }
  };

  const activeCount = staffList.filter((s) => s.status === 'active').length;
  const inactiveCount = staffList.filter((s) => s.status !== 'active').length;

  const renderPermissionGrid = (
    perms: StaffPermissions,
    onToggle: (key: StaffPermissionKey) => void
  ) => (
    <div className="space-y-4">
      {PERMISSION_GROUPS.map((group) => (
        <div key={group} className="space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {group}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PERMISSION_CATALOG.filter((item) => item.group === group).map((item) => (
              <label
                key={item.key}
                className={`flex items-start gap-2.5 p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                  perms[item.key]
                    ? 'bg-blue-50/70 border-blue-200'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  checked={perms[item.key]}
                  onChange={() => onToggle(item.key)}
                  className="mt-0.5 rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#0B192C]">{item.label}</p>
                  <p className="text-[11px] text-slate-500 leading-snug">{item.description}</p>
                </div>
              </label>
            ))}
          </div>
        </div>
      ))}

      <div className="flex items-start gap-2.5 p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-500">
        <Lock className="w-4 h-4 mt-0.5 shrink-0" />
        <div>
          <p className="text-xs font-semibold text-slate-700">Manage Staff (Owner Only)</p>
          <p className="text-[11px] leading-snug">
            Only the sole Owner account ({owner.email}) can create, edit, deactivate, or revoke staff roles and permissions.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="space-y-6 animate-fade-up">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            Staff &amp; Multi-Admin Management
          </h2>
          <p className="text-sm text-slate-600">
            Authorize staff accounts, assign roles and individual permissions, revoke access immediately, and monitor activity logs.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] rounded-lg"
          >
            <Plus className="w-4 h-4" />
            Add Staff
          </button>
        </div>
      </div>

      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Total Staff', value: staffList.length, sub: 'Authorized emails' },
          { label: 'Active Staff', value: activeCount, sub: 'Can access portal', color: 'text-emerald-700' },
          { label: 'Deactivated', value: inactiveCount, sub: 'Access blocked', color: 'text-red-700' },
          { label: 'Audit Entries', value: auditLogs.length, sub: 'Immutable activity log' },
        ].map((card) => (
          <div key={card.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">{card.label}</p>
            <p className={`mt-1.5 font-mono tabular-nums text-2xl font-bold ${card.color || 'text-[#0B192C]'}`}>
              {card.value}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">{card.sub}</p>
          </div>
        ))}
      </div>

      {/* Owner lock strip */}
      <div className="bg-[#0B192C] text-white rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#1D4ED8] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-blue-300">Sole Super Admin (Owner)</p>
            <p className="text-sm font-mono font-medium truncate">{owner.email}</p>
          </div>
        </div>
        <span className="text-xs text-slate-300">
          Staff cannot change their own roles or permissions, and cannot access this section.
        </span>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setTab('staff')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            tab === 'staff' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-[#0B192C]'
          }`}
        >
          <UserCheck className="w-3.5 h-3.5" />
          Staff Accounts ({staffList.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('logs')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors ${
            tab === 'logs' ? 'bg-white text-[#0B192C] shadow-sm' : 'text-slate-600 hover:text-[#0B192C]'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          Activity History ({auditLogs.length})
        </button>
      </div>

      {errorMsg && (
        <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="h-44 bg-white border border-slate-200 rounded-xl animate-pulse" />
      ) : tab === 'staff' ? (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={staffSearch}
              onChange={(e) => setStaffSearch(e.target.value)}
              placeholder="Search staff name, email, or role..."
              className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredStaff.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-[#0B192C]">No staff accounts added yet</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Click &ldquo;Add Staff&rdquo; to authorize a Manager, Receptionist, or Accountant by email address with custom permissions.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Staff Member</th>
                      <th className="px-4 py-3 font-medium">Role</th>
                      <th className="px-4 py-3 font-medium">Permissions</th>
                      <th className="px-4 py-3 font-medium">Status</th>
                      <th className="px-4 py-3 font-medium">Last Login</th>
                      <th className="px-4 py-3 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredStaff.map((s) => {
                      const roleMeta = ROLE_META[s.role] || ROLE_META.receptionist;
                      const enabledCount = countEnabledPermissions(s.permissions);
                      return (
                        <tr key={s.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-[#0B192C]">{s.fullName}</p>
                            <p className="text-xs font-mono text-slate-500">{s.email}</p>
                          </td>
                          <td className="px-4 py-3.5">
                            <span className={`text-xs font-semibold px-2 py-1 rounded border ${roleMeta.badgeClass}`}>
                              {roleMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="text-xs font-medium text-slate-800">
                              {enabledCount} / {PERMISSION_CATALOG.length} enabled
                            </p>
                            {s.permissions?.approvePayments && (
                              <p className="text-[11px] font-medium text-amber-700">
                                Payment approval enabled
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3.5">
                            <span
                              className={`text-xs font-semibold px-2 py-0.5 rounded ${
                                s.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-red-50 text-red-700'
                              }`}
                            >
                              {s.status === 'active' ? 'Active' : 'Deactivated'}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-600 font-mono">
                            {s.lastLoginAt ? formatTimestampDateTime(s.lastLoginAt) : 'Never'}
                          </td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditModal(s)}
                                className="text-xs font-semibold text-[#1D4ED8] hover:underline"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={statusBusyId === s.id}
                                onClick={() => void handleToggleStatus(s)}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded border transition-colors disabled:opacity-50 ${
                                  s.status === 'active'
                                    ? 'text-amber-800 border-amber-200 bg-amber-50 hover:bg-amber-100'
                                    : 'text-emerald-800 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                                }`}
                              >
                                {s.status === 'active' ? (
                                  <>
                                    <UserX className="w-3.5 h-3.5" />
                                    Deactivate
                                  </>
                                ) : (
                                  <>
                                    <UserCheck className="w-3.5 h-3.5" />
                                    Activate
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRevokeTarget(s)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-red-700 border border-red-200 bg-red-50 hover:bg-red-100 rounded transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                Revoke
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={logSearch}
                onChange={(e) => setLogSearch(e.target.value)}
                placeholder="Search actions or details..."
                className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={logActorFilter}
              onChange={(e) => setLogActorFilter(e.target.value)}
              className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg"
            >
              <option value="ALL">All Staff &amp; Owner</option>
              {uniqueLogActors.map((email) => (
                <option key={email} value={email}>
                  {email}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredLogs.length === 0 ? (
              <p className="p-8 text-sm text-slate-500 text-center">
                No activity logs recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-medium">Date &amp; Time</th>
                      <th className="px-4 py-3 font-medium">Actor</th>
                      <th className="px-4 py-3 font-medium">Action</th>
                      <th className="px-4 py-3 font-medium">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredLogs.map((log) => {
                      const roleMeta = ROLE_META[log.actorRole] || ROLE_META.receptionist;
                      return (
                        <tr key={log.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 text-xs font-mono text-slate-600 whitespace-nowrap">
                            {formatTimestampDateTime(log.createdAt)}
                          </td>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-[#0B192C] text-xs">{log.actorName}</p>
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-[11px] font-mono text-slate-500">{log.actorEmail}</span>
                              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded border ${roleMeta.badgeClass}`}>
                                {roleMeta.label}
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="text-xs font-mono font-semibold text-slate-800 bg-slate-100 px-2 py-0.5 rounded">
                              {log.action}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-xs text-slate-700 max-w-md">
                            {log.details}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add Staff Modal */}
      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Add & Authorize Staff Account"
        subtitle="Staff sign in using their own email via Google or Email/Password."
        size="lg"
      >
        <form onSubmit={handleCreateStaff} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={addForm.fullName}
                onChange={(e) => setAddForm({ ...addForm, fullName: e.target.value })}
                placeholder="e.g., Bilal Ahmed"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Staff Email Address</label>
              <input
                type="email"
                required
                maxLength={100}
                value={addForm.email}
                onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                placeholder="staff@example.com"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Assigned Role</label>
              <select
                value={addForm.role}
                onChange={(e) => handleAddRoleChange(e.target.value as AssignableStaffRole)}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
              >
                <option value="manager">Manager</option>
                <option value="receptionist">Receptionist</option>
                <option value="accountant">Accountant</option>
              </select>
              <p className="mt-1 text-[11px] text-slate-500">{ROLE_META[addForm.role].summary}</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Initial Password (optional)
              </label>
              <input
                type="password"
                minLength={6}
                value={addForm.initialPassword}
                onChange={(e) => setAddForm({ ...addForm, initialPassword: e.target.value })}
                placeholder="Leave blank for Google Sign-In"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <p className="mt-1 text-[11px] text-slate-500">
                If provided, a login is created and a verification email is sent.
              </p>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display text-sm font-bold text-[#0B192C]">
                Individual Permissions
              </h3>
              <button
                type="button"
                onClick={() =>
                  setAddForm((prev) => ({
                    ...prev,
                    permissions: { ...DEFAULT_ROLE_PERMISSIONS[prev.role] },
                  }))
                }
                className="text-xs font-medium text-[#1D4ED8] hover:underline"
              >
                Reset to {ROLE_META[addForm.role].label} defaults
              </button>
            </div>
            {renderPermissionGrid(addForm.permissions, toggleAddPerm)}
          </div>

          {addError && (
            <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
              {addError}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={addBusy}
              className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
            >
              {addBusy ? 'Authorizing...' : 'Authorize Staff'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Staff Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Edit Staff Role & Permissions"
        subtitle={editing?.email}
        size="lg"
      >
        {editing && (
          <form onSubmit={handleSaveEdit} className="space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Role</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value as AssignableStaffRole)}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="manager">Manager</option>
                  <option value="receptionist">Receptionist</option>
                  <option value="accountant">Accountant</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Account Status</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'active' | 'inactive')}
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="active">Active</option>
                  <option value="inactive">Deactivated</option>
                </select>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200">
              <div className="flex items-center justify-between mb-3">
                <h3 className="font-display text-sm font-bold text-[#0B192C]">
                  Custom Permissions
                </h3>
                <button
                  type="button"
                  onClick={() => setEditPerms({ ...DEFAULT_ROLE_PERMISSIONS[editRole] })}
                  className="text-xs font-medium text-[#1D4ED8] hover:underline"
                >
                  Apply {ROLE_META[editRole].label} preset
                </button>
              </div>
              {renderPermissionGrid(editPerms, (key) =>
                setEditPerms((prev) => ({ ...prev, [key]: !prev[key] }))
              )}
            </div>

            {editError && (
              <div className="p-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {editError}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 text-sm border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={editBusy}
                className="px-5 py-2 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-60 rounded-lg"
              >
                {editBusy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Revoke Access Confirmation Modal */}
      <ConfirmActionModal
        open={Boolean(revokeTarget)}
        onClose={() => setRevokeTarget(null)}
        title="Remove Staff Access Permanently"
        subtitle={revokeTarget ? `${revokeTarget.fullName} · ${revokeTarget.email}` : ''}
        description={
          <p>
            This will permanently remove <strong>{revokeTarget?.fullName}</strong>&apos;s Admin Panel authorization and immediately terminate any active session.
          </p>
        }
        impactItems={[
          'Admin Panel login access will be blocked immediately.',
          'All historical activity audit logs created by this staff member will be permanently preserved for security auditing.',
          'Tip: Use Deactivate instead if you may need to reactivate this staff account later.',
        ]}
        confirmLabel="Revoke Access"
        alternativeLabel="Deactivate Instead"
        onAlternative={
          revokeTarget && revokeTarget.status === 'active'
            ? () => {
                const target = revokeTarget;
                setRevokeTarget(null);
                void handleToggleStatus(target);
              }
            : undefined
        }
        requireText="DELETE"
        busy={revokeBusy}
        onConfirm={handleConfirmRevoke}
      />
    </div>
  );
}
