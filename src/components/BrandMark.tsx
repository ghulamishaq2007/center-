export function BrandMark({
  className = 'w-8 h-8',
  inverted = false,
}: {
  className?: string;
  inverted?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        width="40"
        height="40"
        rx="10"
        fill={inverted ? '#1D4ED8' : '#0B192C'}
      />
      <path
        d="M11 14.5L20 10L29 14.5L20 19L11 14.5Z"
        fill={inverted ? '#FFFFFF' : '#60A5FA'}
      />
      <path
        d="M14 18.2V24.2C14 26.2 16.7 28 20 28C23.3 28 26 26.2 26 24.2V18.2L20 21.2L14 18.2Z"
        fill="#FFFFFF"
      />
      <path
        d="M29 14.5V22.5"
        stroke={inverted ? '#BFDBFE' : '#93C5FD'}
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
