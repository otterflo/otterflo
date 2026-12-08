/*
 * The emoji the picker offers: a curated set for marking work, by group, each with the words a
 * search matches. Written by hand, so the picker needs no emoji package. Framework-free.
 */

export interface EmojiEntry {
  emoji: string;
  /** Lower-case words a search matches, the emoji's name first. */
  words: string[];
}

export interface EmojiGroup {
  label: string;
  emoji: EmojiEntry[];
}

/** Each line: the emoji, then its words. */
const GROUPS: Array<[string, string]> = [
  [
    "Work",
    `📌 pin pushpin important
📎 paperclip attach
📝 memo note write draft
✏️ pencil edit write
🖊️ pen sign
📋 clipboard checklist
✅ check done complete yes
☑️ ballot check box task
📊 chart bar stats report
📈 chart up growth trend
📉 chart down decline
🗂️ dividers index files
📁 folder files
📂 open folder
🗃️ card box archive
🗄️ cabinet files storage
📅 calendar date schedule
🗓️ spiral calendar plan schedule
📆 tear off calendar date
⏰ alarm clock deadline time
⏳ hourglass waiting time
🧾 receipt invoice bill
💼 briefcase work business
📦 package box shipping product
🏷️ label tag price
🔖 bookmark saved
📣 megaphone announce marketing
📢 loudspeaker announce
💡 bulb idea
🔍 search magnifier research
🧭 compass direction strategy
🎯 target goal aim
🏁 flag finish launch
🚩 red flag issue
🧪 test tube experiment test
🧰 toolbox tools
🔧 wrench fix tool
🛠️ tools build
⚙️ gear settings
🔑 key access secret
🔒 lock private secure
🛡️ shield security safe
🧩 puzzle piece plugin
📐 ruler design measure
🖇️ linked paperclips connect`,
  ],
  [
    "Communication",
    `💬 speech chat comment
🗨️ speech bubble talk
💌 love letter mail email
✉️ envelope mail email
📧 email mail
📨 incoming envelope inbox
📮 postbox mail send
📞 phone call
☎️ telephone call
📱 mobile phone app
💻 laptop computer
🖥️ desktop computer
⌨️ keyboard type
🖨️ printer print
📰 newspaper news press
📚 books library docs
📖 open book read guide
📓 notebook notes
📔 notebook decorated journal
🗞️ rolled newspaper press
🔔 bell notification alert
🎙️ microphone podcast audio
🎧 headphones audio support
📷 camera photo
🎥 movie camera video
🎬 clapper film video
📺 television tv
🔗 link url`,
  ],
  [
    "Symbols",
    `⭐ star favorite
🌟 glowing star highlight
✨ sparkles new magic
🔥 fire hot urgent
⚡ lightning bolt fast energy
💎 gem diamond premium
❤️ red heart love
🧡 orange heart
💛 yellow heart
💚 green heart
💙 blue heart
💜 purple heart
🖤 black heart
🤍 white heart
💯 hundred perfect score
❗ exclamation important
❓ question help
⚠️ warning caution
🚫 no prohibited blocked
⛔ no entry stop
✔️ check mark done
❌ cross no cancel
➕ plus add
🔴 red circle
🟠 orange circle
🟡 yellow circle
🟢 green circle
🔵 blue circle
🟣 purple circle
⚫ black circle
⚪ white circle
🟥 red square
🟧 orange square
🟨 yellow square
🟩 green square
🟦 blue square
🟪 purple square
♻️ recycle reuse
🔄 repeat refresh cycle
🆕 new
🆗 ok`,
  ],
  [
    "People",
    `😀 grin happy smile
😊 smile blush happy
😎 cool sunglasses
🤔 thinking question
🥳 party celebrate
😴 sleep tired
🤖 robot bot agent ai
👋 wave hello hi
👍 thumbs up yes good
👏 clap applause
🙌 raised hands celebrate
🤝 handshake deal partner
💪 muscle strong
🙏 thanks please
👀 eyes look review
🧠 brain think smart
👤 person user
👥 people team users
🧑‍💻 technologist developer coder
🧑‍🎨 artist designer creative
🧑‍🏫 teacher training
🧑‍💼 office worker business
🦸 hero superhero
👑 crown king queen leader`,
  ],
  [
    "Nature",
    `🌱 seedling grow start
🌿 herb leaf plant
🍀 clover luck
🌳 tree
🌲 evergreen tree pine
🎄 christmas tree holiday
🌵 cactus desert
🌸 blossom flower spring
🌻 sunflower summer
🌹 rose flower
🍁 maple leaf fall autumn
🍂 fallen leaves fall
🌊 wave water ocean sea
💧 droplet water
☀️ sun sunny summer
🌙 moon night
☁️ cloud
🌈 rainbow
❄️ snowflake winter cold
⛄ snowman winter
🔆 bright
🌍 earth globe world europe africa
🌎 earth globe world americas
🌏 earth globe world asia
🏔️ mountain snow peak
⛰️ mountain hike
🏝️ island beach
🌋 volcano
🦦 otter
🐻 bear
🦊 fox
🐶 dog puppy
🐱 cat kitten
🐝 bee busy
🦋 butterfly
🐢 turtle slow
🐙 octopus
🦉 owl wise
🐳 whale
🦄 unicorn magic`,
  ],
  [
    "Food and things",
    `☕ coffee hot drink
🍵 tea
🍕 pizza food
🍔 burger food
🍎 apple fruit
🍋 lemon fruit
🍓 strawberry fruit
🥑 avocado
🍪 cookie
🎂 birthday cake celebrate
🍰 cake dessert
🥂 cheers celebrate toast
🍷 wine
🎁 gift present holiday
🎈 balloon party
🎉 party popper celebrate launch
🎊 confetti celebrate
🕯️ candle light cozy
🛍️ shopping bags retail
🛒 cart shopping ecommerce
💰 money bag revenue
💵 dollar money cash
💳 credit card payment
🪙 coin money
🏆 trophy win award
🥇 gold medal first
🎨 palette art design paint
🖌️ paintbrush art design
🖼️ framed picture image art
🎵 music note song
🎮 game controller play
🧸 teddy bear toy
🪴 potted plant
🛋️ couch home
🧶 yarn craft
🧵 thread sew`,
  ],
  [
    "Travel and places",
    `🚀 rocket launch ship fast
✈️ airplane travel flight
🚗 car drive
🚚 truck delivery shipping
🚲 bicycle bike
⛵ sailboat sail
🚢 ship boat
🗺️ map world
📍 round pushpin location place
🏠 house home
🏡 house garden home
🏢 office building company
🏬 department store retail
🏪 store shop
🏭 factory manufacturing
🏗️ construction build
🏛️ classical building institution
⛺ tent camp
🎪 circus tent event
🏟️ stadium event
🗼 tower
🗽 statue liberty
⛲ fountain
🌉 bridge
🏰 castle
🎢 roller coaster`,
  ],
];

const parse = (lines: string): EmojiEntry[] =>
  lines
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [emoji, ...words] = line.split(/\s+/);
      return { emoji: emoji!, words };
    });

export const EMOJI_GROUPS: EmojiGroup[] = GROUPS.map(([label, lines]) => ({ label, emoji: parse(lines) }));

/** Every emoji once, in group order. */
export const ALL_EMOJI: EmojiEntry[] = (() => {
  const seen = new Set<string>();
  const out: EmojiEntry[] = [];
  for (const group of EMOJI_GROUPS) {
    for (const entry of group.emoji) {
      if (seen.has(entry.emoji)) continue;
      seen.add(entry.emoji);
      out.push(entry);
    }
  }
  return out;
})();

/** Emoji whose words start with every word of `query`, name matches first. Empty query: none. */
export function searchEmoji(query: string, limit = 64): EmojiEntry[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: Array<{ entry: EmojiEntry; score: number }> = [];
  for (const entry of ALL_EMOJI) {
    let score = 0;
    let all = true;
    for (const term of terms) {
      const index = entry.words.findIndex((word) => word.startsWith(term));
      if (index < 0) {
        all = false;
        break;
      }
      score += index === 0 ? 0 : 1;
    }
    if (all) hits.push({ entry, score });
  }
  return hits
    .sort((a, b) => a.score - b.score)
    .slice(0, limit)
    .map((hit) => hit.entry);
}
