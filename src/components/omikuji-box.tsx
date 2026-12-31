import { useId } from "react";

/**
 * おみくじの箱 (朱塗りの六角柱)。300×420 の座標で描く。
 * 棒は穴より上だけ見えるように切り抜き、stickClassName の動きで出す。
 */
export function OmikujiBoxArt({
  boxClassName,
  stickClassName,
}: {
  boxClassName?: string;
  stickClassName?: string;
}) {
  const id = useId();
  const url = (k: string) => `url(#${id}${k})`;
  return (
    <g className={boxClassName}>
      <defs>
        <linearGradient id={`${id}l`}>
          <stop offset="0" stopColor="#6d0f16" />
          <stop offset="1" stopColor="#a31621" />
        </linearGradient>
        <linearGradient id={`${id}c`}>
          <stop offset="0" stopColor="#c81e2c" />
          <stop offset="0.35" stopColor="#ea4a4f" />
          <stop offset="1" stopColor="#bd1a27" />
        </linearGradient>
        <linearGradient id={`${id}r`}>
          <stop offset="0" stopColor="#8f131d" />
          <stop offset="1" stopColor="#560b12" />
        </linearGradient>
        <linearGradient id={`${id}g`}>
          <stop offset="0" stopColor="#a86a12" />
          <stop offset="0.45" stopColor="#ffe9a3" />
          <stop offset="1" stopColor="#a4640f" />
        </linearGradient>
        <linearGradient id={`${id}w`}>
          <stop offset="0" stopColor="#d9a864" />
          <stop offset="0.5" stopColor="#f8dfae" />
          <stop offset="1" stopColor="#c48f4a" />
        </linearGradient>
        {/* 穴の手前のふちまで。棒の下側は箱の中にあるので見せない */}
        <clipPath id={`${id}h`}>
          <path d="M0 -200 H300 V92 H162 A12 5 0 0 1 138 92 H0 Z" />
        </clipPath>
      </defs>

      {/* 側面 3 枚 */}
      <path d="M85 92 L117 108 V338 L85 322 Z" fill={url("l")} />
      <path d="M117 108 H183 V338 H117 Z" fill={url("c")} />
      <path d="M183 108 L215 92 V322 L183 338 Z" fill={url("r")} />
      {/* 金の帯 (上と下) */}
      {[0, 206].map((y) => (
        <path
          key={y}
          d={`M85 ${98 + y} L117 ${114 + y} H183 L215 ${98 + y} V${110 + y} L183 ${126 + y} H117 L85 ${110 + y} Z`}
          fill={url("g")}
        />
      ))}
      {/* 上の面と穴 */}
      <path d="M85 92 L117 76 H183 L215 92 L183 108 H117 Z" fill="#d9363e" />
      <path
        d="M85 92 L117 76 H183 L215 92 L183 108 H117 Z"
        fill="none"
        stroke={url("g")}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <ellipse cx="150" cy="92" rx="12" ry="5" fill="#1a0406" />
      {/* 棒 */}
      <g clipPath={url("h")}>
        <g className={stickClassName}>
          <rect x="144" y="96" width="12" height="150" rx="3" fill={url("w")} />
          <rect x="144" y="96" width="12" height="20" rx="3" fill="#c81e2c" />
        </g>
      </g>
      {/* 札 */}
      <rect
        x="128"
        y="146"
        width="44"
        height="136"
        rx="3"
        fill="#fffaf0"
        stroke={url("g")}
        strokeWidth="2.5"
      />
      <g
        fill="#2a0a0d"
        fontSize="30"
        fontWeight="700"
        textAnchor="middle"
        fontFamily="'Hiragino Mincho ProN','Yu Mincho','Noto Serif JP','Noto Serif CJK JP',serif"
      >
        <text x="150" y="184">
          御
        </text>
        <text x="150" y="224">
          神
        </text>
        <text x="150" y="264">
          籤
        </text>
      </g>
    </g>
  );
}
