/**
 * The workspace map open as a tab in Files (W116), at `/w/{ws}/map`. Tabs are node ids; the map's
 * tab id is `map:workspace`, which no node id can be (they are UUIDs), so the files store keeps it
 * like any other tab.
 */

export const MAP_TAB_ID = "map:workspace";

export const isMapTab = (id: string | null | undefined): boolean => id === MAP_TAB_ID;
