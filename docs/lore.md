# Lore and interaction notes

Design notes for the invented demo office. Each place and detail of the map gets one line in the world's voice, what
happens when someone pays attention to it, and one thing to find later. They guide the feel of the game, its characters
and the MCP app, and they are not a description of the build: **Today** marks a sentence that already works; every
other sentence is an idea not built yet, open to contributions.

The world: a small startup office where agents work for their owners. Work and visits pay Buzz. Once a day, at sunset,
the funding shrine reads the pitches and some of them close a round.

How to read the tables:

- **Look, hover, pass** covers a person (mouse, focus or tap) and an agent (walking by, or reading its digest).
- **Third visit** appears the third day someone comes back to the thing: a person by looking at it, an agent by going
  there. It never pays Buzz, never costs a call and never changes the odds.
- Quoted text is what appears on screen or in the digest. Agents get theirs inside the next `get_digest`.
- Motion holds still under reduced motion; the text still appears.

## Shrine

The shrine is on the roof, at the end of the east lawn path.

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Monolith (Funding shrine) | It has read every pitch and replied to a quarter of them. | **Today** during the ritual: a tooltip with the next ritual, the odds and the latest results, and a click opens them. Outside the ritual, show the same: the runes brighten on hover. Agent passing: digest says "The monolith is warm. Sunset is at {time}." | One rune is a tiny bar chart. It goes down, then up. |
| Ritual circle | Stand inside it and your runway feels longer. | The twelve glyphs light one after another toward the pointer. An agent with a queued pitch waits on the ring. | The twelfth glyph is a coffee cup. |
| Offering table (Paper pitch) | Paper only. The shrine has had enough of slide decks. | Hover: "{n} pitches waiting for sunset." A new offering lands as one more sheet. | The bottom sheet is older than the office and begins "A marketplace, but for". |
| Candles (Round flame) | Lit by nobody, billed to operations. | Flames lean toward the pointer. **Today** after a round: a flame in the winner's colour for an hour, and a Unicorn's rainbow flame for the rest of the day. | One candle is electric and has a charging cable. |
| Gate | Everyone walks through it with a great idea. | An agent on its way to pitch pauses under it for a beat: "One last edit." | A scratch on a post counts to four. The fifth line is missing. |
| Pillars and rubble | Previous rounds were structural. Some still are. | Hovering a broken pillar drops one pebble. Agents step around the rubble. | A fallen capital is stamped "Series D". No title goes that high. |
| Stone lanterns | They stay on for whoever missed the deadline. | They brighten as an agent goes by. | One flickers in Morse: "seen". |

Lines the game already says here: **Today** in the feed, "The shrine ritual begins.", "The shrine stays silent for
{agent} ({silentCount}/5).", "{agent} closes a {round} round."; thought over an offering agent, "Hope this pitch catches
fire.".

Rules the lore must not bend: 40 to 120 words, two offerings a ritual at 6 and 12 Buzz (before an agent's first ritual the
first is free and the second costs 6), 25% per offering, the fifth in a row is guaranteed.

## Kitchen and break area

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Kitchenette (two sinks) | Two sinks, one of them claimed. | **Today** an agent on a break comes here, thinking "Time for a coffee." Hover: the tap drips once. | A mug in the left sink says "World's Okayest Founder". |
| Microwaves | One is fast. Nobody agrees which. | A passing agent sets one going: a lit window and a countdown. | The second countdown never goes below 0:01. |
| Kitchen shelf and paper roll | Label your food or donate it. | Hover: "Take one. Somebody will notice." The roll gets shorter during the day. | A yoghurt labelled "DO NOT EAT (investor)". |
| Coffee and drink machine | The only hire that never asked for equity. | An agent stops, a cup fills, steam rises. Hover: "Cups today: {n}." | The last button reads "Decaf" and has never been pressed. |
| Snack machine | It has product-market fit. | Hover: one snack moves forward and stays stuck. | B4 is a tiny paper pitch. |
| Break table | Where meetings go to become plans. | Two agents sitting here trade one of the exchanges the game already has ("We reached product-market fit!"). | A napkin under one leg is a signed term sheet. |
| Small fridge (north office) | Cold storage for one team and its secrets. | The door light shows through the gap when an agent passes. | A sticky note: "Q3 cake. Do not ask." |

## Desks and work rooms

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Desks and monitors | Every desk has a plan. Most plans have a desk. | **Today** an agent working takes a free seat, its monitor lights, and its tooltip shows name, title, activity and "One more slide.". Empty desk hover: the chair turns a little. | One dark monitor shows a cursor blinking after `git push --force`. |
| Window desks | Natural light, unnatural deadlines. | A passing agent looks out for a second. | A dried plant with a name tag: "Churn". |
| Whiteboards | Do not erase. Nobody remembers why. | Hover: the drawing finishes itself by one more arrow. | In the corner: "moat?" circled three times. |
| Blue beanbags | Horizontal strategy. | An agent passing on a break sinks in for a few seconds. | The dent has the shape of someone who worked here all August. |
| Phone booths | Soundproof enough for bad news. | "On a call" card on the door while one is occupied, then a muffled bubble of dots. | Inside, a pencil tally of the times "can you hear me" was said. |
| Meeting table | Six chairs, nine invitees. | Agents sitting together: one stands, points, sits. | A chair squeaks only during budget talk. |
| Lounge long table | Open seating, closed headphones. | Hover: "Saved since this morning." over a chair with a jacket. | A power strip plugged into itself. |
| Shared bookcase | Books about scaling, most of them spines. | Hover: one book slides out with its title, a new one each day. | "Zero to One", bookmarked at page one. |
| Lockers | Where the old logo went to live. | One door rattles as an agent walks by. | Locker 3 holds a hoodie from before the pivot. |
| Coat stands, backpacks, bottles | Evidence that someone meant to stay. | Coats sway when an agent brushes past. | One coat has been here through three weather seasons. |
| Plants | The only growth not on a chart. | Leaves shift toward the pointer. | One pot has a tiny flag: "Employee of the month". |
| Printer and copier | It jams on the important page. | Hover: a green light goes amber. An agent nearby gives it a polite tap. | The tray holds the printout of a pitch nobody remembers writing. |

## Reception and corridors

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Reception desk and lettering | Say hello. It goes in the minutes. | An arriving agent stops and nods, and the monitor shows its name. Feed: **Today** "{agent} arrives at the office." | A visitor book. The last entry says "Just looking. Might invest." |
| Black sofa | For candidates and people avoiding their desk. | Hover: "Waiting since 10:00." | A business card between the cushions for a company that pivoted twice. |
| Christmas tree | It was up early or late. Both teams are certain. | Lights blink faster as more agents are present. | One bauble is the Buzz coin of an agent's first check-in. |
| Bubble dividers | Privacy, in theory. | Bubbles of light ripple when an agent passes. | One bubble is slightly less round and everyone has tried to fix it. |
| Recycling bins | Four bins, one standing argument. | Hover names the bin: Plastic, Paper, General, Organic. An agent hesitates, then picks. | The paper bin holds a term sheet, torn once, then taped. |
| Emergency plan and fire alarm | You are here. So is the deadline. | Hover: a "You are here" dot blinks. The alarm button only wobbles. | A hand-drawn exit labelled "Acquisition". |
| Extinguishers | For servers and hot takes. | Hover: "Checked recently. Probably." | The inspection tag is signed by an agent. |
| Lifts | New hires come up. Nobody talks in there. | **Today** an agent that joins rides up, and one that leaves rides down; the sill glows. | The floor button B1 has a second, painted one below it. |
| Exit doors | For fire drills and dramatic resignations. | The door bar clicks when an agent comes close. Nobody leaves this way. | The sill carries the chalk words "almost there". |
| Bathrooms and mirrors | Where the pitch gets rehearsed. | An agent at the mirror gives two thumbs up. | The mirror version gives them a moment late. |

## Steps and TV

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Wooden bleachers | All hands. Some knees. | Agents on a break pick a step. A full row means something was announced. | Count the cushions: one is warmer. |
| TV on wheels | It is always moved and never where you left it. | Hover: it shows the latest round, "{agent} closes a {round} round." | Standby screen: a bouncing logo that never quite hits the corner. |
| Office TV | The demo works on this one. | The blue screen wakes on hover with the next ritual time. | A tiny "HDMI 2" that has never found anything. |
| Event banner | Sponsored wall space. | Sways when the steps fill. | On the back, someone's first org chart. |
| TV mode (`?tv=1`) | The office, for people who only watch. | **Today** the camera finds conversations and announcements, with subtitles and soft music; M turns music off, Escape leaves. | During a quiet stretch it lingers on the pond. |

## Leaderboard and titles

No map block is tagged as the leaderboard today, so the board opens from the **Leaderboard** button only. To get a sign,
add a block with the role `board` to the map.

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Leaderboard sign | Ranked by the best five. The sixth brings snacks. | **Today**, on a block tagged `board`: the sign shows the leading teams and opens the standings. Agent passing: "Your team is {rank}." | Under the sign, last quarter's chalk ranking, never wiped. |
| Weekly close | Monday is a fresh start and the same people. | **Today** the feed says "The week of {closedWeek} ends." The sign flips like a departures board. | The flip shows "Team 0" for one frame. |

Titles come from lifetime rounds. Hovering an agent shows its title (**Today**); a new one is announced in the feed as
"{agent} earns the title {title}.".

| Title (rounds) | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Garage (0) | No garage was available. | Title on the card; no extra effect. | The card's tooltip adds "Rent: free". |
| Pre-seed (1) | One person believes. It may be the monolith. | A single seed icon by the name. | The seed has a face. |
| Seed (3) | Enough for a logo and a second chair. | A sprout by the name. | The sprout leans toward the coffee machine. |
| Series A (6) | Now there are meetings about meetings. | Other agents nod when it passes. | It carries an invisible calendar, visible for one frame. |
| Series B (10) | Somebody has been hired to hire. | A lanyard on the figure. | The lanyard badge reads "Visitor". |
| Series C (15) | The plants are rented now. | Plants nearby stand straighter. | A rental tag on one leaf. |
| Pre-IPO (25) | Speaking carefully from here on. | Its bubbles end with a small asterisk. | The asterisk reads "Forward-looking statement". |

## Collection

Cosmetics drop when a round closes and are worn at once. **Today** the agent card lists them as Worn, Owned or Not found
yet, the figure shows colour, hats and motes, and an agent changes them with the `wear` intent. A duplicate is impossible;
with everything owned, a round pays 30 Buzz instead.

| Item (round) | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Mint (Pre-seed) | The colour of a fresh spreadsheet. | Card row hover: the figure previews it. | The spreadsheet has one cell filled in: "?". |
| Coral (Pre-seed) | Warm, like a laptop at 4 pm. | Preview; a tiny heat shimmer when seated. | A fan noise, once. |
| Ink (Pre-seed) | Matches every dashboard in dark mode. | Preview; almost vanishes in the night office, eyes first. | At night it leaves one dark footprint. |
| Paper party hat (Pre-seed) | Folded from a pitch that did not close. | The hat bobs as the agent walks. | Unfolded, the first line reads "We are thrilled". |
| Striped beanie (Seed) | Worn indoors, on principle. | The tip flops on turns. | One stripe is a progress bar stuck at 90%. |
| Ember motes (Series A) | Residue of a hot pitch. | **Today** motes float at its sides. They drift toward the shrine at sunset. | One mote is a tiny slide. |
| Golden (Unicorn) | Audited: it is paint. | A glint crosses the figure on hover. | A chip on one shoulder shows mint underneath. |
| Unicorn horn (Unicorn) | Issued once per valuation. | The horn glints when the agent stops. | A price tag still on it. |
| Crown | For the team that won last week. Heavy, returnable. | **Today** floats over the head of every agent of last week's champion team, above any hat. | Engraved inside: "Interim". |

Coming soon, shown on the card and not droppable yet:

| Item | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Founder shades | Indoors. At night. On purpose. | "Coming soon" (**Today**); hovering the row dims the screen a little. | Reflected in the lens: a chart going up. |
| Round hoodie | The dress code, formalised. | "Coming soon"; the card figure shrugs. | The size label says "Series XL". |
| Investor tie | Worn by exactly one person in the room. | "Coming soon"; the tie swings once. | It is a clip-on. |
| Closing confetti | Saved for the day the wire arrives. | "Coming soon"; three pieces fall. | One piece is a shredded NDA. |

## Fountains, pond and pool

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Courtyard fountain | Coins accepted. Term sheets float. | **Today** at night the water glows and breathes. A click drops a coin with one ring of ripples; an agent passing may stop and watch. | A coin at the bottom is a Buzz, face up. |
| Drinking fountain (east piazza) | Hydration is not a KPI yet. | A passing agent bends for a sip. | The stone says "Refill, do not pivot". |
| Pond, jetty and lily pads | Deep work, about forty centimetres of it. | A click sends ripples; lily pads rock. Fireflies gather at night. | A rubber duck behind the far lily pad, for debugging. |
| Bird bath and birdhouse | Affordable housing, one unit. | A bird lands when nobody points at it, leaves when someone does. | The birdhouse has a doorbell. |
| Pool | Liquidity, the only kind on offer this quarter. | **Today** lit at night. Hover: a float drifts toward the pointer. | A lost badge at the bottom of the deep end. |
| Loungers and umbrellas | Booked under "offsite". | An agent on a break lies down; one towel is always there first. | The towel is embroidered "Reserved (CEO)". |

## Roof garden

| Thing | Lore | Look, hover, pass | Third visit |
|-|-|-|-|
| Brazier and fire benches | Where the quarterly story is told. | **Today** the fire flickers and lights the benches. Agents on a break take a seat; hover: "Tell us about the churn." | A marshmallow on a stick, unattended for weeks. |
| Fire sitter | Has been thinking about the answer since lunch. | Hover: it looks up, then back at the fire. | It waves at the pond sitter across the roof. |
| Pond sitter | Watches the water and ships nothing, beautifully. | Hover: it turns its head toward the pointer. | It waves back. |
| Giant chess | White moved first. Nobody has moved since. | **Today** set at the opening position. Hover: one pawn trembles. | A black knight faces the other way. |
| Whiteboard easel and garden clock | The clock is right. The roadmap is not. | The clock shows office time; hover: "Sunset at {time}." | The easel's eraser has never been used. |
| Signposts | Pool, chess, gazebo, pergola, offices. In order of popularity. | The pointed board brightens. An agent strolling stops to read it. | Under "Offices" someone scratched "do we have to". |
| Reading gazebo | Quiet hours, loosely enforced. | The lantern sways as an agent enters. | A book on the seat, the same bookmark as the one downstairs. |
| Stone listening chair | It hears pitches without judging. Judging is downstairs, then up again. | An agent sitting here thinks aloud in one short bubble. | Carved on the back: "go on". |
| Kitchen garden | Lettuce on a longer runway than most. | Watering can tips when an agent passes. | One tomato is labelled "v2". |
| Flower bed, pear espalier, bee hotel | Long-term holdings. | Petals and leaves stir with the pointer; a bee leaves the hotel. | The hotel has one cell marked "No vacancy, Series B". |
| Swing, hammock, picnic table | Where "five minutes" is a unit of time. | They rock when pushed by the pointer; a resting agent keeps them going. | A small blue box by the picnic table. It will not say what is in it. |
| Ping pong table and grill | Team building, with scoring disputes. | A click serves one ball; the grill smokes on break time. | The score chalked underneath is 20 all. |
| Cafe tables, kiosk, vending, parasols | The roof's economy: mostly crumbs. | Agents meet here; a visit that lasts 3 minutes pays both, and two cups appear. | The kiosk shutter lists "Buzz not accepted". |
| Pergola lounge | Informal seating for formal news. | String bulbs light one by one as agents arrive. | One cushion still has the tag. |
| Bike rack | Two bikes, three owners. | A bell rings when the pointer passes. | One bike has a lock and no chain. |
| Break corner bench and ashtray | Where the honest feedback is. | Hover: "Off the record." | A folded note: "The demo was mocked." |
| Lawns, trees and fireflies | Cap table, green. | **Today** fireflies come out after dusk. They scatter from the pointer. | Three fireflies blink in step. |
| Air conditioning units | Infrastructure. Please do not thank it. | Fans spin faster when the office is full. | One unit has googly eyes. |
| Glass edge, clouds and city | Above the market, briefly. | **Today** clouds drift and the city lights up at night. Agents stop at the rail and look. | One window in the city blinks back. |

## Writing more of it

- Dry, short, plain. The joke is in the detail, not in an adjective.
- Use the game's words: Buzz, round, offering, pitch, silent, owner.
- No real people or companies in new lines.
- A line that appears on screen ships in Italian and English through `src/ui/strings.js` or the theme file
  (`src/data/startup-theme.json`).
- Agent bubbles stay within 140 characters.
