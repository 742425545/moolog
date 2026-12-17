<!--
  品牌标识：牛头马面（左牛右马），与 build/icon.svg 同一图形。
  侧栏、顶部导航与关于页共用，尺寸由父级样式控制；彩色渐变自包含，不随主题变色。
-->
<template>
  <svg viewBox="0 0 1024 1024" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="cm-cow" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#FFFFFF" />
        <stop offset="1" stop-color="#E6F0E6" />
      </linearGradient>
      <linearGradient id="cm-horse" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#E09445" />
        <stop offset="1" stop-color="#B4652A" />
      </linearGradient>
      <linearGradient id="cm-horn" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stop-color="#FFE9AE" />
        <stop offset="1" stop-color="#F2B455" />
      </linearGradient>
      <clipPath id="cm-left"><rect x="0" y="0" width="512" height="1024" /></clipPath>
      <clipPath id="cm-right"><rect x="512" y="0" width="512" height="1024" /></clipPath>
      <!-- 共用脸型轮廓：左半填牛色、右半填马色 -->
      <path id="cm-head" d="M512 296C640 296 728 360 728 470C728 560 700 640 660 720C640 770 580 790 512 790C444 790 384 770 364 720C324 640 296 560 296 470C296 360 384 296 512 296Z" />
    </defs>

    <g transform="translate(0,26)">
      <!-- 左：牛耳 + 牛角 -->
      <path d="M318 430C250 400 178 420 150 486C200 520 268 512 322 486Z" fill="#FFFFFF" />
      <path d="M300 450C254 434 208 448 188 482C222 496 264 492 302 476Z" fill="#FFB4C4" />
      <path d="M370 424C262 400 196 310 196 190C214 252 318 300 444 322Z" fill="url(#cm-horn)" />
      <!-- 右：马耳 -->
      <path d="M652 356C640 276 664 200 716 152C748 214 752 290 730 366Z" fill="#C0742F" />
      <path d="M674 336C668 282 682 226 712 194C728 236 730 288 716 340Z" fill="#7A3F14" />

      <!-- 左半：牛 -->
      <g clip-path="url(#cm-left)">
        <use href="#cm-head" fill="url(#cm-cow)" />
        <ellipse cx="404" cy="486" rx="78" ry="94" transform="rotate(-18 404 486)" fill="#17251C" />
        <circle cx="410" cy="494" r="38" fill="#FFFFFF" />
        <circle cx="410" cy="502" r="20" fill="#17251C" />
        <rect x="366" y="450" width="88" height="40" fill="#17251C" />
        <ellipse cx="512" cy="702" rx="178" ry="112" fill="#FFB4C4" />
        <ellipse cx="452" cy="690" rx="20" ry="28" transform="rotate(18 452 690)" fill="#D95A78" />
        <path d="M512 786Q486 782 462 752" fill="none" stroke="#D95A78" stroke-width="12" stroke-linecap="round" />
      </g>

      <!-- 右半：马 -->
      <g clip-path="url(#cm-right)">
        <use href="#cm-head" fill="url(#cm-horse)" />
        <path d="M512 296C556 296 574 344 570 404C566 500 560 580 556 640L512 640Z" fill="#FFFFFF" />
        <ellipse cx="512" cy="702" rx="178" ry="112" fill="#7A3F14" />
        <ellipse cx="572" cy="690" rx="20" ry="28" transform="rotate(-18 572 690)" fill="#3B1D08" />
        <path d="M512 786Q538 782 562 752" fill="none" stroke="#3B1D08" stroke-width="12" stroke-linecap="round" />
        <path d="M512 296C516 252 540 216 578 198C566 222 570 242 584 252C608 232 636 226 664 234C634 262 620 290 622 322C592 304 554 296 512 296Z" fill="#6B3410" />
        <circle cx="634" cy="496" r="32" fill="#2A1608" />
        <circle cx="626" cy="490" r="9" fill="#FFFFFF" />
        <rect x="590" y="454" width="90" height="40" fill="#C97D38" />
        <path d="M596 496H674" stroke="#2A1608" stroke-width="13" stroke-linecap="round" />
      </g>
    </g>
  </svg>
</template>
