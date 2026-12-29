import type { TaskAssignee } from "@otterflo/ui/lib/tasks";
import { agentDisplayName } from "@/lib/agents";
import type { Member } from "@/lib/api/types";

/** A person or an agent, as the tasks API has them. Without a name it is looked up in the workspace. */
export type Who = Omit<TaskAssignee, "name"> & { name?: string | null };

/** One line of a list of people and agents. */
export interface WhoRow {
  who: TaskAssignee;
  picture?: string | null;
  /** The person who is looking. */
  you?: boolean;
  /** Their email, when somebody else in the list has the same name. */
  email?: string;
}

export type Person = Pick<Member, "userId" | "name" | "email" | "image">;

/** A person or an agent in one word, which the tasks API takes too: "user:u-1". */
export const whoRef = ({ type, id }: Pick<Who, "type" | "id">) => `${type}:${id}`;

const nameOf = ({ name, email }: Pick<Person, "name" | "email">) => name.trim() || email.trim() || "No name";

/**
 * You, then everyone else by name. Whoever is chosen is always in it, also after they left the workspace.
 * `members` is undefined while they load: you are there already.
 */
export function peopleRows({
  me,
  members,
  exclude,
  chosen,
}: {
  me: Person;
  members?: readonly Person[];
  /** Somebody to leave out, by user id. */
  exclude?: string | null;
  chosen?: Who | null;
}): WhoRow[] {
  const others = (members ?? [])
    .filter(({ userId }) => userId !== me.userId)
    .sort((a, b) => nameOf(a).localeCompare(nameOf(b), undefined, { sensitivity: "base" }) || a.email.localeCompare(b.email));
  const people = [me, ...others].filter(({ userId }) => userId !== exclude);
  const times = new Map<string, number>();
  for (const person of people) times.set(nameOf(person).toLowerCase(), (times.get(nameOf(person).toLowerCase()) ?? 0) + 1);
  const rows: WhoRow[] = people.map((person) => {
    const name = nameOf(person);
    return {
      who: { type: "user", id: person.userId, name },
      picture: person.image,
      you: person.userId === me.userId,
      ...(times.get(name.toLowerCase())! > 1 && person.email !== name ? { email: person.email } : {}),
    };
  });
  if (chosen?.type === "user" && chosen.id !== exclude && !people.some(({ userId }) => userId === chosen.id)) {
    const name = chosen.name?.trim();
    // Until the others are here nobody can say that someone has left.
    if (name || members) rows.push({ who: { type: "user", id: chosen.id, name: name || "Former member" } });
  }
  return rows;
}

/** The agents a page offers, in its order, and the chosen one, also when it isn't offered anymore. */
export function agentRows(agents: readonly { id: string; name: string }[] = [], chosen?: Who | null): WhoRow[] {
  const rows: WhoRow[] = agents.map(({ id, name }) => ({ who: { type: "agent", id, name } }));
  if (chosen?.type === "agent" && !agents.some(({ id }) => id === chosen.id)) rows.push({ who: { type: "agent", id: chosen.id, name: agentDisplayName(chosen) } });
  return rows;
}
