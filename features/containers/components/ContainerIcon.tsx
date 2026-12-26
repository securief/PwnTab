import type { ContainerIcon as ContainerIconName } from '../../../lib/domain/container';

type ContainerIconProps = {
  icon: ContainerIconName;
  color?: string;
  size?: number;
};

/**
 * Clean monochrome inline SVGs for every native Firefox container icon name.
 * Using inline vectors avoids internal `resource://` URL dependencies and adapts cleanly
 * to light and dark themes via `currentColor` or the container's color code.
 */
export function ContainerIcon({ icon, color = 'currentColor', size = 16 }: ContainerIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      {renderIconPath(icon)}
    </svg>
  );
}

function renderIconPath(icon: ContainerIconName) {
  switch (icon) {
    case 'fingerprint':
      return (
        <>
          <path d="M12 10a2 2 0 0 0-2 2c0 1.8.4 3.6 1 5.2" />
          <path d="M14 13.1c0 2.1.4 4.2 1.2 6" />
          <path d="M7.5 10.6A5 5 0 0 1 17 12c0 1.6.2 3.1.6 4.6" />
          <path d="M5 13c0 2.7.8 5.2 2.2 7.2" />
          <path d="M12 3a9 9 0 0 0-9 9" />
          <path d="M20.5 15c.3-1 .5-2 .5-3a9 9 0 0 0-5.4-8.2" />
        </>
      );
    case 'briefcase':
      return (
        <>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M3 13h18" />
        </>
      );
    case 'dollar':
      return (
        <>
          <path d="M12 3v18" />
          <path d="M16.5 7.5A3.5 3.5 0 0 0 13 5h-2a3 3 0 0 0 0 6h2a3 3 0 0 1 0 6h-2.5a3.5 3.5 0 0 1-3.5-2.5" />
        </>
      );
    case 'cart':
      return (
        <>
          <circle cx="9" cy="20" r="1.5" />
          <circle cx="18" cy="20" r="1.5" />
          <path d="M3 4h2l2.4 10.6A2 2 0 0 0 9.4 16H18a2 2 0 0 0 1.9-1.5L21 8H6" />
        </>
      );
    case 'circle':
      return <circle cx="12" cy="12" r="7" />;
    case 'gift':
      return (
        <>
          <rect x="3" y="9" width="18" height="4" rx="1" />
          <path d="M5 13v7a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7" />
          <path d="M12 9v12" />
          <path d="M12 9H8.5a2 2 0 1 1 0-4C11 5 12 9 12 9Z" />
          <path d="M12 9h3.5a2 2 0 1 0 0-4C13 5 12 9 12 9Z" />
        </>
      );
    case 'vacation':
      return (
        <>
          <path d="M21 15l-4-4 3-3-2-2-3 3-8-4-2 2 6 5-3 3-3-1-1 1 4 2 2 4 1-1-1-3 3-3 5 6 2-2Z" />
        </>
      );
    case 'food':
      return (
        <>
          <path d="M5 3v7a2 2 0 0 0 2 2h1v9" />
          <path d="M8 3v5" />
          <path d="M11 3v7a2 2 0 0 1-2 2" />
          <path d="M17 3v18" />
          <path d="M17 3c2.5 1 3 4 3 7h-3" />
        </>
      );
    case 'fruit':
      return (
        <>
          <path d="M12 6c1.5-2.5 4-3 4-3" />
          <path d="M12 6c-3-1-7 1-7 6 0 5 3 9 7 9s7-4 7-9c0-5-4-7-7-6Z" />
        </>
      );
    case 'pet':
      return (
        <>
          <circle cx="7.5" cy="9" r="1.5" />
          <circle cx="11" cy="6.5" r="1.5" />
          <circle cx="15" cy="6.5" r="1.5" />
          <circle cx="18" cy="10" r="1.5" />
          <path d="M12.5 12c-2.5 0-4.5 2.4-4.5 4.8 0 1.8 1.5 2.7 3 2.7h3c1.5 0 3-.9 3-2.7 0-2.4-2-4.8-4.5-4.8Z" />
        </>
      );
    case 'tree':
      return (
        <>
          <path d="M12 3L6 11h4l-3 6h10l-3-6h4L12 3Z" />
          <path d="M12 17v4" />
        </>
      );
    case 'chill':
      return (
        <>
          <path d="M4 17h16" />
          <path d="M7 17a5 5 0 0 1 10 0" />
          <path d="M12 5v3" />
          <path d="M5.6 9.6l2.1 2.1" />
          <path d="M18.4 9.6l-2.1 2.1" />
        </>
      );
    case 'fence':
      return (
        <>
          <path d="M5 20V8l2-3 2 3v12" />
          <path d="M10 20V8l2-3 2 3v12" />
          <path d="M15 20V8l2-3 2 3v12" />
          <path d="M3 11h18" />
          <path d="M3 16h18" />
        </>
      );
  }
}
