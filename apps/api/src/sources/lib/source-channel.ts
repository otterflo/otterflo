// Where source requests and replies travel in Redis (contracts/data-sources.md, "API to runner").
// Framework-free: the runners' channel (src/runners) hands replies on through the same list.

/** API → server runners (consumer group `runner`): `id` and `sealed`. */
export const SOURCE_REQUESTS_STREAM = 'otterflo:source-requests';
/** runner → API: the list a request's reply lands on. */
export const sourceReplyKey = (id: string) => `otterflo:source-replies:${id}`;
/** How long a reply waits on its list for the API. */
export const SOURCE_REPLY_TTL_SECONDS = 60;
