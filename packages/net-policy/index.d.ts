/** The endings only a private network's names have (blocked.json, `internalNames.endings`): `local`, `home.arpa`… */
export declare const INTERNAL_NAME_ENDINGS: readonly string[];

/** 4 or 6 when the text is an IP address as an address is written (no zone, no brackets), 0 otherwise. */
export declare function ipVersion(text: string): 0 | 4 | 6;

/**
 * Whether an address is off the public internet: private, loopback, link-local, documentation,
 * reserved and the like (blocked.json's rules). An address with a zone counts as private, and so
 * does text that isn't an address.
 */
export declare function isPrivateAddress(address: string): boolean;

/** Whether a host name is, or ends in, one of the endings only a private network's names have. */
export declare function hasInternalEnding(name: string): boolean;

/**
 * Whether a host name only means something inside a network: a name of one label (`db`), or one
 * with an internal ending (`localhost`, `printer.local`). In any case, with or without a final
 * dot. An IP address is no name: false.
 */
export declare function isInternalName(host: string): boolean;
