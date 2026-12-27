import { Download, ExternalLink, FileText, Loader2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { resolveSubmissionBlobUrl } from '../lib/submissionFiles';
import { buildUploadDownloadUrl, isSubmissionFileRef, isValidSubmissionFileUrl } from '../lib/utils';

export function useResolvedSubmissionUrl(fileUrl: string | undefined): {
  resolvedUrl: string | null;
  loading: boolean;
  error: string;
} {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(() => {
    if (!fileUrl) return null;
    return isSubmissionFileRef(fileUrl) ? null : fileUrl;
  });
  const [loading, setLoading] = useState<boolean>(() => Boolean(fileUrl && isSubmissionFileRef(fileUrl)));
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!fileUrl) {
      setResolvedUrl(null);
      setLoading(false);
      setError('');
      return;
    }
    if (!isSubmissionFileRef(fileUrl)) {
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
  if (loading) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }
  if (error || !resolvedUrl) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400">
        <FileText className="w-4 h-4" />
      </div>
    );
  }
  return <img src={resolvedUrl} alt={alt} className={className} />;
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

  if (!isValidSubmissionFileUrl(fileUrl)) {
    return (
      <div className="p-6 text-center border border-red-200 rounded-xl bg-red-50 text-sm text-red-700">
        Invalid file link.
      </div>
    );
  }
  if (loading) {
    return (
      <div className="p-10 text-center border border-slate-200 rounded-xl bg-slate-50 text-sm text-slate-500 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading submitted file...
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
    return (
      <div className="bg-slate-900/5 border border-slate-200 rounded-xl p-2 flex items-center justify-center">
        <img
          src={resolvedUrl}
          alt={alt}
          className={imageClassName || 'max-h-[520px] w-auto rounded-lg object-contain'}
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
      Preview is not available for this file type. Use the Download button below.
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
  if (!isValidSubmissionFileUrl(fileUrl)) return null;

  const isFsRef = isSubmissionFileRef(fileUrl);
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
