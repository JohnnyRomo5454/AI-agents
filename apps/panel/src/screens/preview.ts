/** One line of a message, for a list. The number of a citation says nothing without its document next to it. */
export const withoutMarks = (text: string): string => text.replace(/ ?\[\d{1,3}\]/g, "");
