/** One page as the rest of the process sees it. */
export interface Page {
  text: string;
  /**
   * "text": its text is in the file. "scan": it is a picture, without text. "ocr": a picture with the text that a
   * program read from it underneath, which can have mistakes.
   */
  kind: "text" | "scan" | "ocr";
  /** It has text that nobody who opens it can see. */
  hasHiddenText: boolean;
}
