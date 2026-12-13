import { clsx as cn } from "clsx";
import type { SVGProps } from "react";

export const LOGO_VIEW_BOX = 207;

export const LOGO_PATH =
  "M61.58 8.8A103.5 103.5 0 0 0 128.34 203.89Q155.25 198.72 146.97 175.95C138.69 155.25 113.85 127.3 97.29 103.5C81.77 79.69 67.27 49.68 64.17 21.73Q63.13 9.83 61.58 8.8ZM79.69 22.77Q75.55 4.14 91.08 0.83A103.5 103.5 0 0 1 206.48 93.15Q208.03 106.6 193.54 108.67Q157.32 116.95 134.55 117.47Q128.34 117.47 124.2 111.78C107.64 91.08 84.87 51.75 79.69 22.77Z";

export interface LogoProps extends Omit<SVGProps<SVGSVGElement>, "children"> {
  size?: number | string;
}

export function Logo({ size = 18, className, ...props }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${LOGO_VIEW_BOX} ${LOGO_VIEW_BOX}`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="Pond"
      className={cn(className)}
      {...props}
    >
      <title>Pond</title>
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d={LOGO_PATH}
        fill="currentColor"
      />
    </svg>
  );
}
