// What every agent does next: scripted work, the owner's orders, announcements and conversations.
// No three.js, map or timers here: the view gives the time, walks the agents and reports arrivals.
import { fractionOf } from './agent-gait.js';
import { MOMENTS } from './agent-moments.js';
import { PACES } from './agent-walk.js';

const LINE_SECONDS = 4.5;
const SECONDS_PER_WORD = 0.33;
const SILENCE_SECONDS = 60;
// Shortest and longest stay of each activity, counted from the arrival.
const STAY_SECONDS = { code: [40, 70], calls: [25, 45], clients: [30, 50], stroll: [4, 8], idle: [5, 9], eat: [12, 16], coffee: [8, 12] };
const WEIGHTS = { code: 1, calls: 1, clients: 1, stroll: 2 };
const JOB_WEIGHT = 8;
const SEATED = ['code', 'clients'];
const ORDERS = ['eat', 'coffee', 'work'];
const MOMENT_GAP_SECONDS = [4, 11], FIRST_GAP_SECONDS = [1, 4], GREETING_GAP_SECONDS = 25;
const ACTIVITY = { stroll: 'idle', coffee: 'eat', announce: 'talk', meet: 'listen' };

/** How long a text stays up: time to read it, and never less than 4.5 seconds. */
export function readingSeconds(text) {
  return Math.max(LINE_SECONDS, text.trim().split(/\s+/).length * SECONDS_PER_WORD);
}

/**
 * Task = { kind, seatId, seconds, isThere, endsAt, meeting?, request? }. A task without a meeting or
 * a request is scripted work: the only kind that something else may interrupt.
 * @param {{ random?: () => number, onTask?: (id: string, task: any) => void, onEvent?: (event: any) => void }} [options]
 *   onTask starts the walk to a new task's place; arrived(id) must follow, at once or later
 */
export function createAgentSchedule({ random = Math.random, onTask = () => {}, onEvent = () => {} } = {}) {
  const minds = new Map(); // id -> { id, job, task, lastWork, requests, and what drives its moments }
  let meetings = []; // in the order they were asked, the running ones included
  let seats = [];
  let now = 0;

  const isFree = ({ task }) => !task || !(task.meeting || task.request);
  const pairOf = ({ aId, bId }) => [minds.get(aId), minds.get(bId)];

  function start(mind, kind, extra = {}) {
    mind.moment = null;
    const [least, most] = STAY_SECONDS[kind] ?? [Infinity, Infinity];
    mind.task = { kind, seatId: null, seconds: least === most ? least : least + random() * (most - least), isThere: false, endsAt: Infinity, ...extra };
  }

  function pick(options) {
    return options[Math.floor(random() * options.length)];
  }

  // Never the same work twice in a row, so everybody visibly moves on.
  function nextWork(mind) {
    const weights = Object.entries({ ...WEIGHTS, [mind.job]: JOB_WEIGHT }).filter(([kind]) => kind !== mind.lastWork);
    let left = random() * weights.reduce((sum, [, weight]) => sum + weight, 0);
    return weights.find(([, weight]) => (left -= weight) < 0)?.[0] ?? 'stroll';
  }

  function startWork(mind, wanted, request) {
    mind.task = null;
    const taken = new Set([...minds.values()].map(({ task }) => task?.seatId));
    const seat = SEATED.includes(wanted) ? pick(seats.filter(({ id, use }) => use === wanted && !taken.has(id))) : null;
    mind.lastWork = wanted;
    start(mind, SEATED.includes(wanted) && !seat ? 'idle' : wanted, { seatId: seat?.id ?? null, request });
    onTask(mind.id, mind.task);
  }

  function startRequest(mind) {
    const request = mind.requests.shift();
    if (request.kind === 'work') return startWork(mind, mind.job, request);
    // An announcement is made from where the agent is: its seat too, once it has sat down.
    const extra = request.kind === 'announce' ? { seatId: mind.task?.isThere ? mind.task.seatId : null, seconds: readingSeconds(request.text) } : {};
    start(mind, request.kind, { request, ...extra });
    onTask(mind.id, mind.task);
    if (request.kind === 'announce') onEvent({ type: 'announce', fromId: mind.id, text: request.text });
  }

  // Both start together or neither does, and an earlier meeting keeps its place in the queue:
  // nobody holds one partner while waiting for another, so a queue never locks.
  function startMeetings() {
    const claimed = new Set();
    for (const meeting of meetings) {
      const pair = pairOf(meeting);
      if (meeting.state === 'queued' && pair.every(mind => isFree(mind) && !claimed.has(mind))) {
        meeting.state = 'gathering';
        for (const mind of pair) start(mind, 'meet', { meeting });
        for (const mind of pair) onTask(mind.id, mind.task);
        meeting.resolve(meeting.handle);
      }
      for (const mind of pair) claimed.add(mind);
    }
  }

  function closeMeeting(meeting) {
    const { aId, bId, state, line, lines } = meeting;
    meeting.state = 'ended';
    meetings = meetings.filter(other => other !== meeting);
    for (const mind of pairOf(meeting)) if (mind?.task?.meeting === meeting) mind.task = null;
    for (const unsaid of [line, ...lines]) unsaid?.resolve(false);
    if (state === 'open') onEvent({ type: 'meetend', aId, bId });
  }

  function runMeeting(meeting) {
    const { aId, bId, lines } = meeting;
    if (meeting.state === 'gathering' && pairOf(meeting).every(({ task }) => task.isThere)) {
      meeting.state = 'open';
      meeting.quietSince = now;
      onEvent({ type: 'meetstart', aId, bId });
    }
    if (meeting.state === 'open') {
      if (meeting.line && now >= meeting.line.endsAt) {
        meeting.line.resolve(true);
        meeting.line = null;
        meeting.quietSince = now;
      }
      if (!meeting.line && lines.length) {
        const line = meeting.line = lines.shift();
        line.endsAt = now + readingSeconds(line.text);
        onEvent({ type: 'line', fromId: line.fromId, toId: line.fromId === aId ? bId : aId, text: line.text });
      }
    }
    const isSilent = meeting.state === 'open' && now - meeting.quietSince >= SILENCE_SECONDS;
    if (!meeting.line && !lines.length && (meeting.isEnding || isSilent)) closeMeeting(meeting);
  }

  // Drawn from the id and a running count, so the same agent plays the same moments in the same order.
  const draw = mind => fractionOf(`${mind.id}:${mind.draws++}`);
  const drawBetween = (mind, gap) => gap[0] + draw(mind) * (gap[1] - gap[0]);

  /** Starts one of an activity's moments, unless half of the agents are already in one. */
  function playMoment(mind, activity, when, secondsLeft = Infinity) {
    const others = [...minds.values()].filter(({ moment }) => moment).length;
    if (others >= Math.max(1, Math.floor(minds.size / 2))) return false;
    const fitting = MOMENTS[activity].filter(moment => moment.when === when && moment.seconds <= secondsLeft);
    if (!fitting.length) return false; // before drawing: asked on every frame, it must not move the count on
    const options = fitting.filter(({ name }) => name !== mind.lastMoment);
    const choice = options[Math.floor(draw(mind) * options.length)] ?? fitting[0];
    mind.moment = { name: choice.name, seconds: choice.seconds, startedAt: now };
    mind.lastMoment = choice.name;
    return true;
  }

  const activityOf = ({ kind }) => ACTIVITY[kind] ?? kind;
  /** The time an activity keeps free for the moment it ends with. */
  const closingSeconds = activity => Math.max(0, ...MOMENTS[activity].filter(({ when }) => when === 'end').map(({ seconds }) => seconds));

  // Only at work or standing around: never on the way, in a conversation or while announcing.
  function isCalm({ task, moment }) {
    return !moment && task?.isThere && !task.meeting && !task.request && Boolean(MOMENTS[activityOf(task)]);
  }

  function runMoments() {
    for (const mind of minds.values()) {
      if (mind.moment && now >= mind.moment.startedAt + mind.moment.seconds) {
        mind.moment = null;
        mind.nextMomentAt = now + drawBetween(mind, MOMENT_GAP_SECONDS);
      }
      if (!isCalm(mind)) continue;
      const { task } = mind, activity = activityOf(task), left = task.endsAt - now, closing = closingSeconds(activity);
      if (!task.hasOpened) {
        task.hasOpened = true;
        playMoment(mind, activity, 'start');
      } else if (closing && left <= closing + 0.2) playMoment(mind, activity, 'end', left);
      else if (now >= mind.nextMomentAt) playMoment(mind, activity, undefined, left - closing);
    }
  }

  function ask(id, request) {
    const mind = minds.get(id);
    if (!mind) return Promise.reject(new Error(`unknown agent: ${id}`));
    return new Promise(resolve => { mind.requests.push({ ...request, resolve }); });
  }

  return {
    /** Moves everything on to a time in seconds. */
    advance(time) {
      now = time;
      for (const meeting of [...meetings]) if (meeting.state !== 'queued') runMeeting(meeting);
      for (const mind of minds.values()) {
        if (mind.task && now >= mind.task.endsAt) {
          const { request } = mind.task;
          request?.resolve();
          mind.task.request = null;
          if (request?.isGoodNews) for (const other of minds.values()) if (other !== mind && isCalm(other)) playMoment(other, 'idle', 'news');
          if (mind.requests.length) continue; // an announcement may still be made from the seat
          mind.task = null;
        }
      }
      for (const mind of minds.values()) if (isFree(mind) && mind.requests.length) startRequest(mind);
      startMeetings();
      for (const mind of minds.values()) if (!mind.task) startWork(mind, nextWork(mind));
      runMoments();
    },

    arrived(id) {
      const mind = minds.get(id), { task } = mind;
      if (task.isThere) return;
      task.isThere = true;
      task.endsAt = now + task.seconds;
      mind.nextMomentAt = now + drawBetween(mind, FIRST_GAP_SECONDS);
      // Back at work the order is done: from here on it is scripted work like any other.
      if (task.request?.kind === 'work') {
        task.request.resolve();
        task.request = null;
      }
    },

    /** Agents that stay keep what they are doing; whoever leaves ends their own meetings. */
    setAgents(agents) {
      const staying = new Set(agents.map(({ id }) => id));
      // Newcomers first: whoever listens to the end of a meeting finds them already here.
      for (const { id, job } of agents) {
        if (minds.has(id)) minds.get(id).job = job;
        else minds.set(id, { id, job, task: null, lastWork: null, requests: [], moment: null, lastMoment: null, draws: 0, nextMomentAt: 0, nextGreetingAt: 0 });
      }
      for (const meeting of [...meetings]) {
        if (staying.has(meeting.aId) && staying.has(meeting.bId)) continue;
        if (meeting.state === 'queued') meeting.reject(new Error('an agent left before the meeting'));
        closeMeeting(meeting);
      }
      for (const [id, { task, requests }] of minds) {
        if (staying.has(id)) continue;
        for (const request of [task?.request, ...requests]) request?.resolve();
        minds.delete(id);
      }
    },

    /** @param {{ id: string, use: string }[]} next whoever sat on a seat that is gone gets up */
    setSeats(next) {
      seats = next;
      const ids = new Set(seats.map(({ id }) => id));
      for (const mind of minds.values()) {
        const { task } = mind;
        if (!task?.seatId || ids.has(task.seatId)) continue;
        if (task.kind === 'announce') { task.seatId = null; continue; }
        if (task.request) mind.requests.unshift(task.request);
        mind.task = null;
      }
    },

    /** Resolves when the two are free and set off; the meeting's lines wait until both are there. */
    meet(aId, bId) {
      if (aId === bId || !minds.has(aId) || !minds.has(bId)) return Promise.reject(new Error(`cannot meet: ${aId}, ${bId}`));
      return new Promise((resolve, reject) => {
        const meeting = { aId, bId, state: 'queued', line: null, lines: [], quietSince: 0, isEnding: false, resolve, reject, handle: null };
        meeting.handle = {
          /** Resolves once the line has been up for its time: true, or false if the meeting was over. */
          say(fromId, text) {
            if (fromId !== aId && fromId !== bId) return Promise.reject(new Error(`not in this meeting: ${fromId}`));
            if (meeting.isEnding || meeting.state === 'ended') return Promise.resolve(false);
            return new Promise(said => { meeting.lines.push({ fromId, text: String(text), resolve: said }); });
          },
          /** Lines already given are still said. */
          end() { meeting.isEnding = true; }
        };
        meetings.push(meeting);
      });
    },

    /**
     * Resolves when the agent has eaten, or is back at work.
     * @param {string} id
     * @param {string} kind
     * @param {{ pace?: string }} [options] pace for this trip only; without it the agent keeps its own
     */
    order(id, kind, { pace } = {}) {
      if (!ORDERS.includes(kind)) return Promise.reject(new Error(`unknown order: ${kind}`));
      if (pace !== undefined && !PACES.includes(pace)) return Promise.reject(new Error(`unknown pace: ${pace}`));
      return ask(id, { kind, pace });
    },

    /**
     * Resolves when the bubble goes.
     * @param {string} id
     * @param {string} text
     * @param {{ isGoodNews?: boolean }} [options] good news make some of the others dance
     */
    announce: (id, text, { isGoodNews = false } = {}) => ask(id, { kind: 'announce', text: String(text), isGoodNews }),

    /** Somebody is walking past: waves now and then, true when it does. */
    greet(id) {
      const mind = minds.get(id);
      if (!isCalm(mind) || now < mind.nextGreetingAt) return false;
      if (!playMoment(mind, 'idle', 'greeting', mind.task.endsAt - now - closingSeconds(activityOf(mind.task)))) return false;
      mind.nextGreetingAt = now + GREETING_GAP_SECONDS;
      return true;
    },

    /** The moment an agent is in, as applyPose takes it: { name, seconds, progress } or null. */
    momentOf(id) {
      const { moment } = minds.get(id);
      return moment && { name: moment.name, seconds: moment.seconds, progress: Math.min(1, (now - moment.startedAt) / moment.seconds) };
    },

    taskOf: id => minds.get(id).task,

    /** The public state: { activity, partnerId, text }. */
    stateOf(id) {
      const { task } = minds.get(id);
      if (!task) return { activity: 'idle', partnerId: null, text: null };
      const { kind, meeting, request, isThere } = task;
      const partnerId = meeting ? (meeting.aId === id ? meeting.bId : meeting.aId) : null;
      if (!isThere) return { activity: 'walk', partnerId, text: null };
      if (meeting?.line?.fromId === id) return { activity: 'talk', partnerId, text: meeting.line.text };
      return { activity: ACTIVITY[kind] ?? kind, partnerId, text: kind === 'announce' ? request?.text ?? null : null };
    }
  };
}
