/*
 * The ARIA wiring of the chat's pickers (the composer's @ list, the share dialog's people), as
 * the kit's command palette does it: focus stays in the field, which names its list
 * (`aria-controls`) and the highlighted option (`aria-activedescendant`); each option has an id.
 */

export function comboboxOptionId(listId: string, index: number): string {
  return `${listId}-option-${index}`;
}

export function comboboxFieldProps(listId: string, open: boolean, activeIndex: number, count: number) {
  const active = open && activeIndex >= 0 && activeIndex < count;
  return {
    role: "combobox" as const,
    "aria-haspopup": "listbox" as const,
    "aria-autocomplete": "list" as const,
    "aria-expanded": open,
    "aria-controls": open ? listId : undefined,
    "aria-activedescendant": active ? comboboxOptionId(listId, activeIndex) : undefined,
  };
}
