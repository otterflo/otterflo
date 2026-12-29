/**
 * Whether a key belongs to the word an input method is making (Japanese, Chinese…), and not to the field it
 * is typed in: its ↵ takes the word, its Esc drops it. Safari says so only by the key code, for the key that
 * ends the word.
 */
export const composing = (event: { isComposing?: boolean; keyCode?: number }): boolean => event.isComposing === true || event.keyCode === 229
