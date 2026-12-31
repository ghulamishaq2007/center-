import { Download, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { resolveSubmissionBlobUrl } from '../lib/submissionFiles';
import {
  buildUploadDownloadUrl,
  isAdmissionPhotoRef,
  isAssignmentFileRef,
  isCourseImageRef,
  isDemoImageRef,
  isDemoRegPhotoRef,
  isPaymentFileRef,
  isStudentPhotoRef,
  isSubmissionFileRef,
  isValidAssignmentFileUrl,
  isValidCourseImageUrl,
  isValidDemoImageUrl,
  isValidPaymentFileUrl,
  isValidStudentPhotoUrl,
  isValidSubmissionFileUrl,
} from '../lib/utils';

function isFirestoreFileRef(url: string | undefined): boolean {
  return (
    isSubmissionFileRef(url) ||
    isPaymentFileRef(url) ||
    isAdmissionPhotoRef(url) ||
    isStudentPhotoRef(url) ||
    isDemoRegPhotoRef(url) ||
    isDemoImageRef(url) ||
    isCourseImageRef(url) ||
    isAssignmentFileRef(url)
  );
}

function isAnyValidFileUrl(url: string | undefined): boolean {
  return (
    isValidSubmissionFileUrl(url) ||
    isValidPaymentFileUrl(url) ||
    isValidStudentPhotoUrl(url) ||
    isValidDemoImageUrl(url) ||
    isValidCourseImageUrl(url) ||
    isValidAssignmentFileUrl(url)
  );
}

export function useResolvedSubmissionUrl(fileUrl: string | undefined): {
  resolvedUrl: string | null;
  loading: boolean;
  error: string;
} {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!fileUrl) return null;
    return isFirestoreFileRef(fileUrl) ? null : fileUrl;
  });
  const [loading, setLoading] = useState<boolean>(() => Boolean(fileUrl && isFirestoreFileRef(fileUrl)));
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!fileUrl) {
      setResolvedUrl(null);
      setLoading(false);
      setError('');
      return;
    }
    if (!isFirestoreFileRef(fileUrl)) {
      setResolvedUrl(fileUrl);
      setLoading(false);
      setError('');
      return;
    }
    setLoading(true);
    setError('');
    void resolveSubmissionBlobUrl(fileUrl)
      .then((url) => {
        if (active) {
          setResolvedUrl(url);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to load file.');
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [fileUrl]);

  return { resolvedUrl, loading, error };
}

function describeImageLoadError(fileUrl: string): string {
  if (fileUrl.startsWith('/api/uploads/')) {
    return 'This image points to a legacy upload server path (/api/uploads/) that is missing or inaccessible on this host. Ask the student to re-upload their screenshot.';
  }
  if (fileUrl.includes('firebasestorage.googleapis.com')) {
    return 'This Firebase Storage image could not be loaded. It may have been deleted or Firebase Storage read permissions may be blocking access.';
  }
  return 'This image URL is missing, inaccessible, or could not be decoded. Please ask the student to re-upload a clear JPG or PNG screenshot.';
}

export function SubmissionFileThumb({
  fileUrl,
  alt,
  className,
}: {
  fileUrl: string;
  alt: string;
  className?: string;
}) {
  const { resolvedUrl, loading, error } = useResolvedSubmissionUrl(fileUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedUrl]);

  if (!fileUrl) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-amber-50 text-amber-700 text-[10px] font-medium px-1 text-center">
        <span>Missing</span>
      </div>
    );
  }
  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }
  if (error || !resolvedUrl || imgError) {
    return (
      <div
        className="w-full h-full flex flex-col items-center justify-center bg-red-50 text-red-700 text-[10px] font-medium px-1 text-center"
        title={error || describeImageLoadError(fileUrl)}
      >
        <FileText className="w-3.5 h-3.5 mb-0.5" />
        <span>Broken</span>
      </div>
    );
  }
  return (
    <img
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      onError={() => setImgError(true)}
    />
  );
}

export function SubmissionFileViewer({
  fileUrl,
  fileName,
  isImage,
  isPdf,
  alt,
  imageClassName,
  iframeClassName,
}: {
  fileUrl: string;
  fileName: string;
  isImage: boolean;
  isPdf: boolean;
  alt: string;
  imageClassName?: string;
  iframeClassName?: string;
}) {
  const { resolvedUrl, loading, error } = useResolvedSubmissionUrl(fileUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedUrl]);

  if (!fileUrl || !fileUrl.trim()) {
    return (
      <div className="p-6 text-center border border-amber-200 rounded-xl bg-amber-50 text-sm text-amber-800">
        No screenshot or receipt file was attached to this record.
      </div>
    );
  }
  if (!isAnyValidFileUrl(fileUrl)) {
    return (
      <div className="p-6 text-center border border-red-200 rounded-xl bg-red-50 text-sm text-red-700">
        The stored file URL is invalid or unsupported. Please verify the record or ask the student to re-upload the screenshot.
      </div>
    );
  }
  if (loading) {
    return (
      <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50 text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading uploaded file...
      </div>
    );
  }
  if (error || !resolvedUrl) {
    return (
      <div className="p-6 text-center border border-red-200 rounded-xl bg-red-50 text-sm text-red-700">
        {error || 'Unable to preview this file.'}
      </div>
    );
  }

  if (isImage) {
    if (imgError) {
      return (
        <div className="p-6 text-center border border-red-200 rounded-xl bg-red-50 text-sm text-red-800 space-y-1.5">
          <p className="font-semibold">Uploaded image could not be displayed</p>
          <p className="text-xs text-red-700 max-w-md mx-auto">
            {describeImageLoadError(fileUrl)}
          </p>
        </div>
      );
    }
    return (
      <div className="bg-slate-900/5 border border-slate-200 rounded-xl p-2 flex items-center justify-center">
        <img
          src={resolvedUrl}
          alt={alt}
          referrerPolicy="no-referrer"
          className={imageClassName || 'max-h-[520px] w-auto rounded-lg object-contain'}
          onError={() => setImgError(true)}
        />
      </div>
    );
  }
  if (isPdf) {
    return (
      <iframe
        src={resolvedUrl}
        title={fileName}
        className={iframeClassName || 'w-full h-[520px] border border-slate-200 rounded-xl bg-white'}
      />
    );
  }
  return (
    <div className="p-8 text-center border border-slate-200 rounded-xl bg-slate-50 text-sm text-slate-600">
      Preview is not available for this file type. Use the Open / Download button below.
    </div>
  );
}

export function SubmissionFileActionLink({
  fileUrl,
  fileName,
  mode,
  className,
  title,
  children,
}: {
  fileUrl: string;
  fileName: string;
  mode: 'view' | 'download';
  className?: string;
  title?: string;
  children?: ReactNode;
}) {
  const { resolvedUrl } = useResolvedSubmissionUrl(fileUrl);
  if (!isAnyValidFileUrl(fileUrl)) return null;

  const isFsRef = isFirestoreFileRef(fileUrl);
  const href = !isFsRef
    ? mode === 'download'
      ? buildUploadDownloadUrl(fileUrl, fileName)
      : fileUrl
    : resolvedUrl || undefined;

  return (
    <a
      href={href}
      target={mode === 'view' ? '_blank' : undefined}
      rel={mode === 'view' ? 'noopener noreferrer' : undefined}
      download={mode === 'download' && isFsRef ? fileName : undefined}
      title={title}
      className={className}
      aria-disabled={!href}
      onClick={(e) => {
        if (!href) e.preventDefault();
      }}
    >
      {children || (
        <>
          {mode === 'download' ? <Download className="w-3.5 h-3.5" /> : <ExternalLink className="w-3.5 h-3.5" />}
          {mode === 'download' ? 'Download' : 'View'}
        </>
      )}
    </a>
  );
}
