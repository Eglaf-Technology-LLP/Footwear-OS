export const dialogOpen = (): boolean => document.querySelector('[role="dialog"]') !== null;

/** Which key was pressed with Alt. By its place: on a Mac Alt+C types a letter of its own. */
export function altKey(e: KeyboardEvent): string | null {
  return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat && !dialogOpen() ? e.code : null;
}

export const SHORTCUTS: readonly [string, string][] = [
  ['/', 'Search or scan'], ['F9', 'Save the bill'], ['Alt + 1', 'Cash'], ['Alt + 2', 'UPI'], ['Alt + 3', 'Card'], ['Alt + 4', 'Cash and UPI'], ['Alt + 5', 'Udhaar'], ['Alt + 6', 'Many ways'],
  ['Alt + C', 'Mobile of the customer'], ['Alt + H', 'Next customer, this bill stays open'], ['Alt + T', 'Other open bill'], ['Alt + D', 'Home delivery'], ['Alt + S', 'Pairs out to show'], ['Alt + R', 'Repeat the last bill'], ['Alt + B', 'Discount on the bill'], ['Alt + N', 'Note on the bill'],
  ['Alt + Q', 'Save as quotation'], ['Esc', 'Close a window'], ['?', 'This list'],
];
