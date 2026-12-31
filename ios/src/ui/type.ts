import { fontScale } from "nsh";

// The eight text styles, and nothing between them (DESIGN.md ▸ Text). A colour goes beside them. Semibold is
// the only other weight a style may take.
export const type = {
  /** The app's name, a page that is one message. */
  title: "text-[22px] font-bold leading-[28px]",
  /** A page's or sheet's title, a large button. */
  headline: "text-[17px] font-semibold leading-[22px]",
  /** A part's heading in a reply. */
  heading: "text-[19px] font-semibold leading-[25px]",
  /** What an agent wrote, to be read at length. */
  read: "text-[17px] leading-[25px]",
  /** What is written and picked: your messages, rows, fields. */
  body: "text-[16px] leading-[22px]",
  /** What stands beside it: small buttons, banners, empty pages, a thought. */
  second: "text-[15px] leading-[20px]",
  /** Under a title, over a group, a time. Nothing is smaller. */
  note: "text-[13px] leading-[18px]",
  mono: "font-mono text-[13px] leading-[18px]",
} as const;

/** The reader chose one of the accessibility sizes: what stands beside each other goes under each other. */
export const hugeText = () => fontScale() > 1.5;
