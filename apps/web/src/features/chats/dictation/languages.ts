/*
 * The languages the dictation menu offers. Auto lets the engine tell; a pick helps it with a
 * language it might mistake for another. Tags are BCP-47; the server takes the language part.
 */

export interface DictationLanguage {
  tag: string;
  name: string;
}

export const DICTATION_LANGUAGES: readonly DictationLanguage[] = [
  { tag: "en", name: "English" },
  { tag: "es", name: "Spanish" },
  { tag: "fr", name: "French" },
  { tag: "de", name: "German" },
  { tag: "pt", name: "Portuguese" },
  { tag: "it", name: "Italian" },
  { tag: "nl", name: "Dutch" },
  { tag: "sv", name: "Swedish" },
  { tag: "da", name: "Danish" },
  { tag: "no", name: "Norwegian" },
  { tag: "fi", name: "Finnish" },
  { tag: "pl", name: "Polish" },
  { tag: "cs", name: "Czech" },
  { tag: "uk", name: "Ukrainian" },
  { tag: "ru", name: "Russian" },
  { tag: "tr", name: "Turkish" },
  { tag: "el", name: "Greek" },
  { tag: "he", name: "Hebrew" },
  { tag: "ar", name: "Arabic" },
  { tag: "hi", name: "Hindi" },
  { tag: "ja", name: "Japanese" },
  { tag: "ko", name: "Korean" },
  { tag: "zh", name: "Chinese" },
  { tag: "vi", name: "Vietnamese" },
  { tag: "th", name: "Thai" },
  { tag: "id", name: "Indonesian" },
];

/** The menu's label for a setting: "Auto", "Spanish", or the tag itself for one off the list. */
export function languageLabel(tag: string): string {
  if (tag === "auto") return "Auto";
  return DICTATION_LANGUAGES.find((language) => language.tag === tag)?.name ?? tag;
}

/** The browser's speech recognition needs a language: the pick, else the browser's own. */
export function recognitionLanguage(tag: string, browserLanguage: string | undefined): string {
  if (tag !== "auto") return tag;
  return browserLanguage?.trim() || "en-US";
}
