/**
 * Files Home's place in the files store (contracts/product-api.md, "Files Home"): Home is what the
 * workbench shows while no tab is active. Its row in the tree is selected with this id, which no
 * node id can be (they are UUIDs), as the map's row is (`map:workspace`).
 */
export const HOME_ID = "home:workspace";

export const isHome = (id: string | null | undefined): boolean => id === HOME_ID;

/**
 * What the Files workbench shows: the open tab beside the chat; the chat alone when the address
 * names one (`?chat=`) and no tab is open; else Home.
 */
export function workbenchView(input: { activeTab: string | null; chatId: string | null | undefined }): "tab" | "chat" | "home" {
  if (input.activeTab) return "tab";
  return input.chatId ? "chat" : "home";
}
