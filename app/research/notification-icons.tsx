import type { ReactNode } from "react";

/** The line icons of the phone-notification settings (notification-page-view.tsx); the PRO feature tour's phone-notification page shows
 * the same ones beside the video (owner pack pro-samples-pc2-1201). */
const svg = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
export const icons = {
  bell: svg(<><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></>),
  target: svg(<><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="4" /><circle cx="12" cy="12" r=".8" fill="currentColor" /></>),
  earnings: svg(<><path d="M4 19V9M10 19V5M16 19v-7M21 19H3" /></>),
  news: svg(<><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M8 9h8M8 13h8M8 16h5" /></>),
  notebook: svg(<><path d="M6 4h11a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6z" /><path d="M6 4v16M10 9h5" /></>),
  calendar: svg(<><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></>),
  weekly: svg(<><rect x="5" y="4" width="14" height="16" rx="2" /><path d="M8 16v-3M12 16V8M16 16v-5" /></>),
  chat: svg(<><path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /></>),
  moon: svg(<><path d="M19 14.5A7.5 7.5 0 0 1 9.5 5a7.5 7.5 0 1 0 9.5 9.5z" /></>),
  pencil: svg(<><path d="M5 19l1-4L16.5 4.5a2 2 0 0 1 3 3L9 18z" /><path d="M14.5 6.5l3 3" /></>),
  anchor: svg(<><circle cx="12" cy="5" r="2" /><path d="M12 7v13M8 11h8M5 14a7 7 0 0 0 14 0" /></>),
  price: svg(<><path d="M4 17l5-5 4 3 7-8" /><path d="M3 7h18" strokeDasharray="2 2.5" /></>),
};
