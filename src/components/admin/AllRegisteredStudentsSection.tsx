import {
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Search,
  ShieldCheck,
  User,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { SubmissionFileThumb } from '../SubmissionFileLink';
import type { Student } from '../../lib/types';
import {
  cleanCnicDigits,
  isValidStudentPhotoUrl,
  maskCnic,
} from '../../lib/utils';

interface AllRegisteredStudentsSectionProps {
  students: Student[];
  canRevealCnic: boolean;
  canResetPassword: boolean;
  onViewProfile: (student: Student) => void;
  onViewFullPicture: (student: Student) => void;
  onResetPassword: (student: Student) => void;
}

export function AllRegisteredStudentsSection({
  students,
  canRevealCnic,
  canResetPassword,
  onViewProfile,
  onViewFullPicture,
  onResetPassword,
}: AllRegisteredStudentsSectionProps) {
  const [search, setSearch] = useState('');
  const [revealedIds, setRevealedIds] = useState<Set<string>>(() => new Set());

  // Always reset revealed CNICs when leaving or reloading the list
  useEffect(() => {
    return () => {
      setRevealedIds(new Set());
    };
  }, []);

  const toggleRevealCnic = (id: string) => {
    if (!canRevealCnic) return;
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const counts = useMemo(() => {
    return {
      total: students.length,
      active: students.filter((s) => s.status === 'active').length,
      inactive: students.filter((s) => s.status !== 'active').length,
      withPhoto: students.filter((s) => isValidStudentPhotoUrl(s.photoUrl)).length,
    };
  }, [students]);

  const filtered = useMemo(() => {
    const raw = search.trim();
    if (!raw) return students;
    const q = raw.toLowerCase();
    const digitsQuery = raw.replace(/\D/g, '');
    return students.filter((s) => {
      const nameMatch = s.fullName.toLowerCase().includes(q);
      const idMatch = s.studentId.toLowerCase().includes(q);
      const cnicMatch =
        s.cnic.toLowerCase().includes(q) ||
        (digitsQuery.length > 0 && cleanCnicDigits(s.cnicDigits || s.cnic).includes(digitsQuery));
      const phoneDigits = (s.phone || '').replace(/\D/g, '');
      const phoneMatch =
        (s.phone || '').toLowerCase().includes(q) ||
        (digitsQuery.length > 0 && phoneDigits.includes(digitsQuery));
      return nameMatch || idMatch || cnicMatch || phoneMatch;
    });
  }, [students, search]);

  return (
    <div className="space-y-5 animate-fade-up">
      {/* Header & Summary */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-[#0B192C]">
            All Registered Students
          </h2>
          <p className="text-sm text-slate-600">
            Complete directory of enrolled students with private profile pictures, masked CNICs, and authorized admin controls.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: 'Total Registered', value: counts.total, color: 'text-[#0B192C]' },
          { label: 'Active Accounts', value: counts.active, color: 'text-emerald-700' },
          { label: 'Deactivated', value: counts.inactive, color: 'text-slate-600' },
          { label: 'With Profile Picture', value: counts.withPhoto, color: 'text-[#1D4ED8]' },
        ].map((stat) => (
          <div key={stat.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs font-medium text-slate-500">{stat.label}</p>
            <p className={`mt-1 font-mono text-2xl font-bold tabular-nums ${stat.color}`}>
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {/* Privacy Notice */}
      <div className="flex items-start gap-2.5 px-4 py-3 bg-blue-50/70 border border-blue-200 rounded-xl text-xs text-blue-900">
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[#1D4ED8]" />
        <p>
          CNIC / B-Form numbers are masked by default for privacy and student pictures are restricted to authorized admins. Password reset actions are logged in the admin activity log without ever storing or displaying original passwords.
        </p>
      </div>

      {/* Search */}
      <div className="bg-white border border-slate-200 rounded-xl p-4">
        <div className="relative max-w-xl">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by student name, Student ID, CNIC / B-Form, or WhatsApp number..."
            className="w-full pl-9 pr-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/25 focus:border-[#1D4ED8]"
          />
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Showing <strong className="font-mono text-[#0B192C]">{filtered.length}</strong> of{' '}
          <strong className="font-mono text-[#0B192C]">{students.length}</strong> registered students
        </p>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <p className="p-10 text-sm text-slate-500 text-center">
            {students.length === 0
              ? 'No registered students found in the database yet.'
              : 'No registered students match your search.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-medium">Student</th>
                  <th className="px-4 py-3 font-medium">Student ID</th>
                  <th className="px-4 py-3 font-medium">Father Name</th>
                  <th className="px-4 py-3 font-medium">CNIC / B-Form</th>
                  <th className="px-4 py-3 font-medium">WhatsApp</th>
                  <th className="px-4 py-3 font-medium">Enrolled Course</th>
                  <th className="px-4 py-3 font-medium">Registered</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => {
                  const hasPhoto = isValidStudentPhotoUrl(s.photoUrl);
                  const isRevealed = canRevealCnic && revealedIds.has(s.id);
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {isValidStudentPhotoUrl(s.photoUrl) ? (
                            <button
                              type="button"
                              onClick={() => onViewFullPicture(s)}
                              title="View full picture"
                              className="w-10 h-10 rounded-full overflow-hidden border border-slate-200 bg-slate-100 shrink-0 hover:ring-2 hover:ring-blue-300"
                            >
                              <SubmissionFileThumb
                                fileUrl={s.photoUrl}
                                alt={s.fullName}
                                className="w-full h-full object-cover"
                              />
                            </button>
                          ) : (
                            <div className="w-10 h-10 rounded-full bg-[#0B192C] text-white text-xs font-bold flex items-center justify-center shrink-0">
                              {s.fullName.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <span className="font-semibold text-[#0B192C] whitespace-nowrap">
                            {s.fullName}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-[#0B192C] whitespace-nowrap">
                        {s.studentId}
                      </td>
                      <td className="px-4 py-3 text-slate-700 whitespace-nowrap">
                        {s.fatherName}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <span>{isRevealed ? s.cnic : maskCnic(s.cnic)}</span>
                          {canRevealCnic && (
                            <button
                              type="button"
                              onClick={() => toggleRevealCnic(s.id)}
                              title={isRevealed ? 'Hide CNIC number' : 'Reveal CNIC number'}
                              className="p-1 text-slate-400 hover:text-[#1D4ED8] rounded hover:bg-blue-50"
                            >
                              {isRevealed ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-700 whitespace-nowrap">
                        {s.phone || '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <p className="text-slate-800 font-medium">{s.courseName}</p>
                        <p className="text-xs text-slate-500">{s.batchName}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {s.admissionDate || '—'}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`text-xs font-semibold px-2 py-0.5 rounded border ${
                            s.status === 'active'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-600 border-slate-200'
                          }`}
                        >
                          {s.status === 'active' ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewProfile(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#0B192C] border border-slate-200 hover:bg-slate-100 rounded-lg"
                          >
                            <User className="w-3.5 h-3.5" />
                            View Profile
                          </button>
                          <button
                            type="button"
                            disabled={!hasPhoto}
                            onClick={() => onViewFullPicture(s)}
                            title={hasPhoto ? 'View full-size student picture' : 'No picture uploaded'}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#1D4ED8] bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            View Full Picture
                          </button>
                          {canResetPassword && (
                            <button
                              type="button"
                              onClick={() => onResetPassword(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg"
                            >
                              <KeyRound className="w-3.5 h-3.5" />
                              Reset Password
                            </button>
                          )}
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
  );
}
