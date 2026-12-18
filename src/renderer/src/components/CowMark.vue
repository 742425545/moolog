<!--
  品牌标识：草原奶牛（与 build/icon.svg 同一图形），侧栏、顶部导航与关于页共用。
  只保留奶牛主体，放在 .brand-logo 的主题渐变底上，尺寸由父级样式控制。
-->
<template>
  <svg viewBox="70 190 830 700" fill="none" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="cm-cow" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#FFFFFF" />
        <stop offset="1" stop-color="#E6F0E6" />
      </linearGradient>
      <linearGradient id="cm-horn" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0" stop-color="#FFE9AE" />
        <stop offset="1" stop-color="#F2B455" />
      </linearGradient>
      <clipPath id="cm-body-clip"><rect x="350" y="390" width="420" height="300" rx="150" /></clipPath>
      <clipPath id="cm-head-clip"><circle cx="322" cy="456" r="150" /></clipPath>
    </defs>

    <!-- 地面投影 -->
    <ellipse cx="512" cy="832" rx="304" ry="40" fill="#0A4A28" opacity=".38" />

    <!-- 尾巴 -->
    <path d="M756 474C826 468 862 530 852 606C846 656 828 692 806 714" fill="none" stroke="#E9F1E9" stroke-width="24" stroke-linecap="round" />
    <path d="M808 700C808 742 792 782 770 806C750 778 770 736 808 700Z" fill="#1B2B21" />

    <!-- 远侧两条腿 -->
    <rect x="430" y="620" width="68" height="190" rx="34" fill="#DCE8DC" />
    <rect x="430" y="762" width="68" height="50" rx="25" fill="#2A2018" />
    <rect x="616" y="620" width="68" height="190" rx="34" fill="#DCE8DC" />
    <rect x="616" y="762" width="68" height="50" rx="25" fill="#2A2018" />

    <!-- 身体 + 花斑 -->
    <rect x="350" y="390" width="420" height="300" rx="150" fill="url(#cm-cow)" />
    <g clip-path="url(#cm-body-clip)" fill="#1B2B21">
      <ellipse cx="560" cy="462" rx="108" ry="68" transform="rotate(-8 560 462)" />
      <ellipse cx="718" cy="624" rx="80" ry="60" transform="rotate(18 718 624)" />
      <ellipse cx="468" cy="660" rx="44" ry="32" />
    </g>

    <!-- 乳房 -->
    <ellipse cx="592" cy="688" rx="48" ry="32" fill="#FFB8C6" />
    <ellipse cx="580" cy="714" rx="11" ry="15" fill="#F09BB0" />
    <ellipse cx="607" cy="714" rx="11" ry="15" fill="#F09BB0" />

    <!-- 近侧两条腿 -->
    <rect x="504" y="618" width="72" height="194" rx="36" fill="url(#cm-cow)" />
    <rect x="504" y="764" width="72" height="50" rx="25" fill="#2A2018" />
    <rect x="686" y="618" width="72" height="194" rx="36" fill="url(#cm-cow)" />
    <rect x="686" y="764" width="72" height="50" rx="25" fill="#2A2018" />

    <!-- 耳朵 + 牛角（头后） -->
    <path d="M240 380C186 356 130 376 106 424C152 454 212 446 252 414Z" fill="#F5EFE0" />
    <path d="M222 394C184 382 148 394 130 422C162 438 200 434 228 418Z" fill="#FFB8C6" />
    <path d="M260 336C224 300 216 250 240 212C268 248 284 286 296 320Z" fill="url(#cm-horn)" />
    <path d="M360 316C352 274 370 232 408 208C424 246 420 286 408 318Z" fill="url(#cm-horn)" />

    <!-- 头 + 头斑 + 眼 + 口鼻 -->
    <circle cx="322" cy="456" r="150" fill="url(#cm-cow)" />
    <g clip-path="url(#cm-head-clip)">
      <ellipse cx="404" cy="380" rx="86" ry="74" transform="rotate(-14 404 380)" fill="#1B2B21" />
    </g>
    <ellipse cx="292" cy="444" rx="21" ry="25" fill="#17251C" />
    <circle cx="284" cy="435" r="7" fill="#FFFFFF" />
    <ellipse cx="180" cy="506" rx="94" ry="68" fill="#FFB8C6" />
    <ellipse cx="150" cy="496" rx="13" ry="19" transform="rotate(14 150 496)" fill="#D95A78" />
    <ellipse cx="204" cy="494" rx="13" ry="19" transform="rotate(-14 204 494)" fill="#D95A78" />
    <path d="M160 540Q182 560 206 538" fill="none" stroke="#D95A78" stroke-width="10" stroke-linecap="round" />
  </svg>
</template>
