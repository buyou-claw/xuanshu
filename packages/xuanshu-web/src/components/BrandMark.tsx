/**
 * 玄枢品牌标：圆环 + 过心辐条 + 偏心枢点（承接 docs/design/ui-v1/assets/brand/brand-mark-color.svg）。
 */
export function BrandMark({ size = 22, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.6" stroke="currentColor" strokeWidth="1.85" />
      <path d="M12 13.6 L12 3.9" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
      <circle cx="12" cy="15.4" r="2.2" fill="currentColor" />
    </svg>
  )
}
