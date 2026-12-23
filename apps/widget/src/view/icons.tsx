const icon = (path: string, size = 22) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={path} />
  </svg>
);
export const ChatIcon = () => icon("M4 5.5h16v11H11l-4.5 3.5v-3.5H4zM8 9.5h8M8 12.8h5", 27);
export const CloseIcon = () => icon("M6 6l12 12M18 6L6 18");
export const SendIcon = () => icon("M4 12h15M13 6l6 6-6 6");
export const ArrowIcon = () => icon("M9 5l7 7-7 7", 14);
