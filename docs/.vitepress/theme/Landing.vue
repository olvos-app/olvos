<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The website's front page: the live demo (demo/), one change explained, and the questions Olvos answers. Its pictures
     are the app itself with sample data (scripts/screenshots.mjs). -->
<script setup>
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Landmark,
  Maximize2,
  MonitorSmartphone,
  Play,
  Server,
} from '@lucide/vue';
import { withBase } from 'vitepress';
import { nextTick, ref, shallowRef } from 'vue';

import Shot from './Shot.vue';

const REPOSITORY = 'https://github.com/olvos-app/olvos';
/** Outside VitePress's own pages, so links to it need a target or its router would look for a page. */
const DEMO = withBase('/demo/');

/** One panel of the demo, by its heading (demo/panel.ts). */
const inDemo = ({ open, panel, advanced }) =>
  `${DEMO}?panel=${encodeURIComponent(panel)}${advanced ? '&advanced' : ''}#/${open}`;

const running = ref(false);
const stage = ref();
/** Starts the demo in the page where there is room for it; a small screen follows the link and gets all of it. */
async function tryHere(event) {
  if (window.innerWidth < 960 || event.metaKey || event.ctrlKey) return;
  event.preventDefault();
  running.value = true;
  await nextTick();
  stage.value.scrollIntoView({ block: 'center' });
  stage.value.querySelector('iframe').focus();
}

/** An example month, in the order it adds up: each step starts where the one before it ended (`at`). */
const STEPS = [
  { name: 'You saved', amount: 2580, from: 0, to: 2580, at: 2580, kind: 'saved' },
  { name: 'Dividends', amount: 110, from: 2580, to: 2690, at: 2690, kind: 'earned' },
  { name: 'Markets fell', amount: -740, from: 1950, to: 2690, at: 1950, kind: 'lost' },
  { name: 'You grew', amount: 1950, from: 0, to: 1950, kind: 'total' },
];
const share = value => `${(value / 2690) * 100}%`;
const euros = value => `${value < 0 ? '−' : '+'}€${Math.abs(value).toLocaleString('en')}`;

const TOPICS = [
  {
    name: 'Every day',
    questions: [
      {
        ask: 'What am I worth?',
        says: 'Accounts, investments, property and pensions, less what you owe. A shared account counts at your share.',
        go: 'See what makes up the total',
        shot: 'sits',
        alt: 'Investments, cash, other assets and debts',
        open: 'overview',
        panel: 'Where it sits',
      },
      {
        ask: 'Where did the money go?',
        says: 'Each category against your own usual month, so the odd one stands out.',
        go: 'Compare a month’s spending',
        shot: 'usual',
        alt: 'Spending by category, each marked with its usual amount',
        open: 'cash-flow',
        panel: 'Compared with usual',
      },
      {
        ask: 'Which bills are coming?',
        says: 'Found from their rhythm, with price rises pointed out.',
        go: 'See the bills ahead',
        shot: 'recurring',
        alt: 'Recurring payments with their next dates',
        open: 'cash-flow',
        panel: 'Recurring payments',
      },
    ],
  },
  {
    name: 'Investments',
    questions: [
      {
        ask: 'What do I own, across everything?',
        says: 'Stocks, ETFs, funds, bonds, crypto and metals from every broker, in one list.',
        go: 'Look through the holdings',
        shot: 'holdings',
        alt: 'A list of holdings with value, gain and share',
        open: 'investments',
        panel: 'Holdings',
      },
      {
        ask: 'Am I good, or was it the market?',
        says: 'Returns by day, month and year, without the money you added, and against an index.',
        go: 'Open the calendar',
        shot: 'days',
        alt: 'A month’s calendar with each day’s gain or loss',
        open: 'investments',
        panel: 'Day by day',
        advanced: true,
      },
      {
        ask: 'How far could it fall?',
        says: 'How far it fell before, how long that lasted, and what it leans on.',
        go: 'Check the risk',
        shot: 'risk',
        alt: 'The biggest fall, yearly swings and days below the high',
        open: 'investments',
        panel: 'Risk',
        advanced: true,
      },
      {
        ask: 'What do my shares pay me?',
        says: 'What was paid, who paid it, and what to expect.',
        go: 'Explore the dividends',
        shot: 'dividends',
        alt: 'Dividends by month and by payer',
        open: 'investments',
        panel: 'Dividends',
        advanced: true,
      },
    ],
  },
  {
    name: 'What’s next',
    questions: [
      {
        ask: 'Where will I be in twenty years?',
        says: 'Growth, retirement, goals and debts, from your own numbers and three cases.',
        go: 'Try the projection',
        shot: 'growth',
        alt: 'A balance growing over twenty years in three cases',
        open: 'planning/growth',
        panel: 'Balance over time',
      },
      {
        ask: 'Should I rent or buy?',
        says: 'Or invest or repay. Both sides with your own assumptions, and what would change the answer.',
        go: 'Try rent or buy',
        shot: 'rent',
        alt: 'Buying a home compared with renting and investing',
        open: 'planning/choices',
        panel: 'Rent or buy?',
        advanced: true,
      },
    ],
  },
];
/** The panel beside the list is as tall as the list: every question and every topic's name. */
const ROWS = TOPICS.reduce((rows, topic) => rows + 1 + topic.questions.length, 0);
const question = shallowRef(TOPICS[0].questions[0]);
/** On a phone the answer opens under its question; the one pressed stays under the finger as the last one closes. */
async function choose(next, event) {
  const button = event.currentTarget;
  const before = button.getBoundingClientRect().top;
  question.value = next;
  await nextTick();
  window.scrollBy({ top: button.getBoundingClientRect().top - before, behavior: 'instant' });
}

const PATH = [
  {
    icon: Landmark,
    name: 'Your banks and brokers',
    says: 'Olvos can only read: it can’t move money or place a trade. Some connect through a service you sign up with.',
  },
  { icon: Server, name: 'Your server', says: 'Everything is kept here, with keys and backups encrypted.' },
  {
    icon: MonitorSmartphone,
    name: 'Your screens',
    says: 'Computer or phone. Other devices need your password, and you can add a second factor.',
  },
];

const COMMANDS = [
  {
    name: 'Docker',
    lines: [
      'docker run -d --name olvos \\',
      '  --restart unless-stopped \\',
      '  -p 127.0.0.1:5173:5173 \\',
      '  -v olvos-data:/data \\',
      '  ghcr.io/olvos-app/olvos:latest',
    ],
  },
  { name: 'Node.js', lines: [`git clone ${REPOSITORY}`, 'cd olvos', 'npm ci && npm run build', 'npm start'] },
];
const command = shallowRef(COMMANDS[0]);
const copied = ref(false);
async function copy() {
  try {
    await navigator.clipboard.writeText(command.value.lines.join('\n'));
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {
    // No clipboard access: the command can still be selected.
  }
}

const HOSTS = [
  ['Tailscale', 'home-server-with-tailscale'],
  ['Cloudflare Tunnel', 'home-server-with-cloudflare-tunnel'],
  ['Render', 'render'],
  ['Railway', 'railway'],
  ['Fly.io', 'flyio'],
  ['Any VPS', 'vps-or-cloud-server'],
  ['NAS or Coolify', 'nas-and-server-panels'],
  ['Kubernetes', 'kubernetes'],
];

const FOOTER = [
  [
    'Use it',
    [
      ['Get started', '/deploy'],
      ['Sources', '/sources'],
      ['Phone app', '/phone-app'],
      ['Known limits', '/known-limits'],
    ],
  ],
  [
    'Trust it',
    [
      ['Security model', '/security-model'],
      ['Outside services', '/outside-services'],
      ['Data export', '/data-export'],
      ['Notice', '/legal'],
    ],
  ],
  [
    'Build on it',
    [
      ['Contributing', `${REPOSITORY}/blob/main/CONTRIBUTING.md`],
      ['Architecture', '/architecture'],
      ['REST API', '/api'],
      ['Roadmap', `${REPOSITORY}/blob/main/ROADMAP.md`],
      ['Changelog', `${REPOSITORY}/blob/main/CHANGELOG.md`],
    ],
  ],
];
const to = link => (link.startsWith('http') ? link : withBase(link));
</script>

<template>
  <div class="front">
    <main>
      <section class="hero">
        <h1>Know what you have, and why it changed.</h1>
        <p>
          Olvos brings your banks, brokers, crypto and everything else you own onto a server of your own. It’s free and
          open source.
        </p>
        <div class="actions">
          <a class="button sun" :href="DEMO" target="_self" @click="tryHere">Try the live demo</a>
          <a class="button" href="#run">Install Olvos</a>
        </div>
      </section>

      <div ref="stage" class="stage">
        <span class="dawn" aria-hidden="true"></span>
        <iframe v-if="running" :src="DEMO" title="Olvos, running with sample data"></iframe>
        <a v-else class="poster" :href="DEMO" target="_self" @click="tryHere">
          <span class="wide"><Shot name="overview" alt="Olvos’s Overview on a computer" /></span>
          <span class="tall"><Shot name="overview-phone" alt="Olvos’s Overview on a phone" /></span>
          <span class="start"><Play :size="20" fill="currentColor" aria-hidden="true" />Use it right here</span>
        </a>
        <p class="note">
          <span
            >The real app with sample data, running only in your browser. It forgets everything when you leave.</span
          >
          <a :href="DEMO" target="_self"><Maximize2 :size="16" aria-hidden="true" />Full page</a>
        </p>
      </div>

      <section class="month">
        <div class="says">
          <h2>€1,950 more this month. Well done, or just lucky?</h2>
          <p>
            Most apps show you the total. Olvos takes it apart: here the saving did all the work, and the markets took
            some of it back.
          </p>
          <p>When a part can’t be known, it says so instead of guessing.</p>
        </div>
        <figure>
          <ol>
            <li v-for="s in STEPS" :key="s.name" :class="s.kind">
              <span class="name">{{ s.name }}</span>
              <span class="plot">
                <i :style="{ bottom: share(s.from), height: share(s.to - s.from) }"></i>
                <strong :style="{ bottom: share(s.to) }">{{ euros(s.amount) }}</strong>
                <b v-if="s.at" :style="{ bottom: share(s.at) }"></b>
              </span>
            </li>
          </ol>
          <figcaption>An example month.</figcaption>
        </figure>
      </section>

      <section class="asks">
        <h2>The questions it answers</h2>
        <div class="desk">
          <template v-for="topic in TOPICS" :key="topic.name">
            <h3>{{ topic.name }}</h3>
            <template v-for="q in topic.questions" :key="q.shot">
              <button type="button" :aria-expanded="q === question" @click="choose(q, $event)">
                {{ q.ask }}<ChevronDown :size="20" aria-hidden="true" />
              </button>
              <div v-if="q === question" class="answer" :style="{ '--rows': ROWS }">
                <p>{{ q.says }}</p>
                <a class="more" :href="inDemo(q)" target="_self"
                  >{{ q.go }}<ArrowRight :size="17" aria-hidden="true"
                /></a>
                <div class="picture"><Shot :name="q.shot" small :alt="q.alt" /></div>
              </div>
            </template>
          </template>
        </div>
      </section>

      <section class="sources">
        <div class="says">
          <h2>Bring what you have</h2>
          <p>
            Banks in Europe, the Americas, Africa, Asia and Australia. Brokers, exchanges and wallets. A file, or a
            value you type in.
          </p>
          <p>Your history stays, even if a bank only shares months of it.</p>
          <p>Many sources are in beta until people confirm them with real accounts.</p>
          <a class="more" :href="withBase('/sources')"
            >See what each source provides<ArrowRight :size="17" aria-hidden="true"
          /></a>
        </div>
        <div class="window">
          <Shot name="sources" small alt="Adding an account: by hand, from a file, or from a broker such as eToro" />
        </div>
      </section>

      <section class="path">
        <div class="says">
          <h2>It lives on your server, not ours</h2>
          <ol>
            <li v-for="stop in PATH" :key="stop.name">
              <component :is="stop.icon" :size="22" aria-hidden="true" />
              <h3>{{ stop.name }}</h3>
              <p>{{ stop.says }}</p>
            </li>
          </ol>
          <p class="aside">
            No Olvos account, no telemetry, no ads. Every outside service it can contact is
            <a :href="withBase('/outside-services')">listed</a>, and the
            <a :href="withBase('/security-model')">security model</a> is public.
          </p>
        </div>
        <div class="phone"><Shot name="cash-flow-phone" alt="Cash flow on a phone" /></div>
      </section>

      <section id="run" class="run">
        <div class="says">
          <h2>Yours in one command</h2>
          <p>
            Run this, then open <strong>127.0.0.1:5173</strong>. It starts with sample data, so nothing is at stake.
          </p>
          <p class="aside">
            Olvos is in beta: keep backups and read the <a :href="withBase('/known-limits')">known limits</a>. You can
            <a :href="withBase('/data-export')">export everything</a> whenever you like, in a documented format.
          </p>
        </div>
        <div class="terminal">
          <div class="bar">
            <button
              v-for="c in COMMANDS"
              :key="c.name"
              type="button"
              :aria-pressed="c === command"
              @click="command = c"
            >
              {{ c.name }}
            </button>
            <button type="button" class="copy" @click="copy">
              <component :is="copied ? Check : Copy" :size="16" aria-hidden="true" />{{ copied ? 'Copied' : 'Copy' }}
            </button>
          </div>
          <pre tabindex="0"><code>{{ command.lines.join('\n') }}</code></pre>
        </div>
        <div class="hosts">
          <h3>Or keep it always on, at home or hosted</h3>
          <ul>
            <li v-for="[name, anchor] in HOSTS" :key="name">
              <a :href="withBase(`/deploy#${anchor}`)">{{ name }}</a>
            </li>
          </ul>
        </div>
      </section>
    </main>

    <footer>
      <div class="about">
        <img :src="withBase('/olvos-mark.svg')" alt="" width="36" height="36" />
        <p>Olvos is free software under the AGPL. It is not financial advice.</p>
        <p>© 2026 The Olvos Authors</p>
      </div>
      <nav v-for="[title, links] in FOOTER" :key="title" :aria-label="title">
        <h2>{{ title }}</h2>
        <a v-for="[text, link] in links" :key="text" :href="to(link)">{{ text }}</a>
      </nav>
    </footer>
  </div>
</template>

<style scoped>
.front {
  --grove: #2c3712;
  --sun: #f2bf2a;
  --page: #faf9f4;
  --tint: #eeebe0;
  --line: #dcd8c8;
  --card: #ffffff;
  --ink: #1b2010;
  --soft: #555c47;
  --leaf: #4f6b19;
  --clay: #b5522f;
  --edge: max(24px, calc((100vw - 1160px) / 2));
  background: var(--page);
  color: var(--ink);
  font-size: 17px;
  line-height: 1.6;
}
.dark .front {
  --grove: #242d10;
  --page: #13150e;
  --tint: #1e2216;
  --line: #363c28;
  --card: #1a1d13;
  --ink: #f1f3e9;
  --soft: #abb19c;
  --leaf: #b7cc6a;
  --clay: #e58a68;
}
section {
  padding: clamp(80px, 9vw, 128px) var(--edge);
}
h1,
h2 {
  font-weight: 700;
  letter-spacing: -0.035em;
  text-wrap: balance;
}
h1 {
  max-width: 10em;
  font-size: clamp(40px, 5.4vw, 72px);
  line-height: 1.04;
}
h2 {
  font-size: clamp(30px, 3.2vw, 42px);
  line-height: 1.14;
}
h3 {
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.35;
}
p {
  color: var(--soft);
  text-wrap: pretty;
}
a:focus-visible,
button:focus-visible,
pre:focus-visible {
  outline: 3px solid var(--leaf);
  outline-offset: 3px;
}
.more,
.aside a {
  color: var(--leaf);
  font-weight: 650;
}
.more {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
}
.aside a {
  text-decoration: underline;
  text-underline-offset: 4px;
}
.more:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

/* The logo as the opening: the sun comes up over the grove, with the app as its horizon. */
.hero {
  padding-block: clamp(48px, 6vw, 88px) 0;
  background: var(--grove);
  color: #fff;
}
.hero a:focus-visible {
  outline-color: #fff;
}
.hero p {
  max-width: 33em;
  margin-block: 22px 32px;
  color: #d3dabf;
  font-size: clamp(17px, 1.4vw, 19px);
}
.dawn {
  position: absolute;
  z-index: 0;
  top: var(--rise);
  right: calc(var(--edge) + 48px);
  width: var(--sun-size);
  aspect-ratio: 1;
  border-radius: 50%;
  background: var(--sun);
  box-shadow: 0 0 140px 30px rgb(242 191 42 / 0.22);
  transform: translateY(-50%);
  animation: dawn 1.3s cubic-bezier(0.2, 0.7, 0.2, 1);
}
@keyframes dawn {
  from {
    transform: translateY(-14%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .dawn {
    animation: none;
  }
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}
.button {
  display: inline-flex;
  align-items: center;
  min-height: 52px;
  padding: 0 24px;
  border: 1px solid rgb(255 255 255 / 0.35);
  border-radius: 10px;
  color: #fff;
  font-size: 17px;
  font-weight: 700;
}
.button:hover {
  border-color: #fff;
}
.sun {
  border-color: var(--sun);
  background: var(--sun);
  color: #1b2010;
}
.sun:hover {
  border-color: #ffd252;
  background: #ffd252;
}
.stage {
  --rise: clamp(48px, 5vw, 64px);
  --sun-size: clamp(300px, 35vw, 500px);
  position: relative;
  padding: var(--rise) var(--edge) 0;
  background: linear-gradient(var(--grove) 62%, var(--page) 62%);
}
.poster,
iframe {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 10;
  max-height: 86vh;
  overflow: hidden;
  border: 0;
  border-radius: 16px;
  background: #eeebe1;
  box-shadow: 0 24px 60px -24px rgb(20 26 6 / 0.55);
}
.dark :is(.poster, iframe) {
  background: #121311;
}
.poster .tall {
  display: none;
}
.start {
  position: absolute;
  bottom: 28px;
  left: 50%;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 56px;
  padding: 0 26px;
  border-radius: 10px;
  background: var(--sun);
  box-shadow: 0 10px 30px -8px rgb(20 26 6 / 0.6);
  color: #1b2010;
  font-weight: 700;
  white-space: nowrap;
  transform: translateX(-50%);
}
.poster:hover .start {
  background: #ffd252;
}
.note {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 24px;
  margin-top: 18px;
  font-size: 16px;
}
.note a {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--leaf);
  font-weight: 650;
}

.month {
  display: grid;
  grid-template-columns: 5fr 6fr;
  gap: 48px clamp(40px, 7vw, 104px);
  align-items: center;
}
.says p {
  max-width: 32em;
  margin-top: 20px;
}
figure {
  margin: 0;
}
figure {
  padding: clamp(20px, 2.6vw, 36px);
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--card);
}
.month ol {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: var(--gap);
  --gap: clamp(8px, 1.6vw, 22px);
}
.month li {
  display: flex;
  flex-direction: column-reverse;
  gap: 12px;
}
.name {
  color: var(--soft);
  font-size: 15px;
  text-align: center;
}
.plot {
  display: block;
  position: relative;
  height: 280px;
  margin-top: 36px;
}
.plot > * {
  position: absolute;
  inset-inline: 0;
}
.plot i {
  min-height: 10px;
  border-radius: 8px;
  background: var(--leaf);
}
.plot strong {
  padding-bottom: 6px;
  font-size: clamp(15px, 1.4vw, 19px);
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
  text-align: center;
}
/* Where one step ends and the next begins. */
.plot b {
  left: 100%;
  width: var(--gap);
  border-top: 2px dotted var(--soft);
}
.earned i {
  background: var(--sun);
}
.lost i {
  background: var(--clay);
}
.lost strong {
  color: var(--clay);
}
.total i {
  background: var(--ink);
}
.total .name {
  color: var(--ink);
  font-weight: 700;
}
figcaption {
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  color: var(--soft);
  font-size: 14px;
}

/* A band of its own: the list and its panel read as one piece, the chosen row running into the panel. */
.asks {
  background: var(--tint);
}
.desk {
  display: grid;
  grid-template-columns: minmax(300px, 4fr) 7fr;
  margin-top: clamp(28px, 3.4vw, 48px);
}
.desk h3 {
  grid-column: 1;
  align-self: end;
  padding: 18px 20px 6px;
  color: var(--soft);
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0;
}
.desk h3:first-child {
  padding-top: 0;
}
.desk button {
  display: flex;
  grid-column: 1;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 46px;
  padding: 8px 20px;
  border-radius: 10px 0 0 10px;
  color: var(--ink);
  font-size: 18px;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.3;
  text-align: left;
}
.desk button:hover {
  color: var(--leaf);
}
.desk [aria-expanded='true'] {
  background: var(--card);
  color: var(--leaf);
}
.desk button svg {
  display: none;
  flex: none;
}
.answer {
  display: flex;
  grid-row: 1 / span var(--rows);
  grid-column: 2;
  flex-direction: column;
  align-items: start;
  height: 680px;
  padding: 36px max(36px, calc((100% - 600px) / 2)) 0;
  overflow: hidden;
  border-radius: 20px;
  background: var(--card);
}
.answer p {
  max-width: 34em;
  color: var(--ink);
}
/* A card taller than the panel runs off its edge; a shorter one sits in the middle of what is left. */
.picture {
  width: 100%;
  margin-block: auto;
  padding-block: 16px 28px;
}
.picture :deep(.shot) {
  border: 1px solid var(--line);
  border-radius: 16px;
}

.sources {
  display: grid;
  grid-template-columns: 5fr 7fr;
  gap: 48px clamp(40px, 6vw, 88px);
  align-items: center;
}
.sources .more {
  margin-top: 14px;
}
.window {
  max-height: 640px;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 20px;
  box-shadow: 0 30px 60px -40px rgb(20 26 6 / 0.45);
}

.path {
  display: grid;
  grid-template-columns: 7fr 5fr;
  gap: 48px clamp(40px, 6vw, 88px);
  padding-bottom: 0;
  background: var(--grove);
  color: #fff;
}
.path .says {
  padding-bottom: clamp(80px, 9vw, 128px);
}
.path li {
  display: grid;
  position: relative;
  grid-template-columns: 52px 1fr;
  column-gap: 20px;
  padding-bottom: 28px;
}
.path ol {
  margin-top: 36px;
}
.path li svg {
  box-sizing: content-box;
  grid-row: 1 / span 2;
  z-index: 1;
  padding: 14px;
  border: 1px solid rgb(255 255 255 / 0.22);
  border-radius: 50%;
  background: var(--grove);
}
.path li:nth-child(2) svg {
  border-color: var(--sun);
  background: var(--sun);
  color: #1b2010;
}
/* The way the data goes, from one stop to the next. */
.path li:not(:last-child)::before {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 25px;
  border-left: 2px dotted rgb(255 255 255 / 0.4);
  content: '';
}
.path li h3 {
  align-self: end;
}
.path p {
  max-width: 32em;
  margin-top: 4px;
  color: #d3dabf;
}
.path .aside {
  margin-top: 12px;
}
.path .aside a {
  color: #fff;
}
.path a:focus-visible {
  outline-color: var(--sun);
}
.phone {
  align-self: end;
  justify-self: center;
  width: min(100%, 340px);
  height: 590px;
  padding: 10px 10px 0;
  overflow: hidden;
  border: 1px solid rgb(255 255 255 / 0.25);
  border-bottom: 0;
  border-radius: 48px 48px 0 0;
  background: #0d0f08;
}
.phone :deep(.shot) {
  border-radius: 38px 38px 0 0;
}
.aside {
  font-size: 16px;
}

.run {
  display: grid;
  grid-template-columns: 5fr 7fr;
  gap: 48px clamp(40px, 6vw, 88px);
  align-items: center;
}
.says strong {
  color: var(--ink);
}
.terminal {
  min-width: 0;
  overflow: hidden;
  border-radius: 20px;
  background: var(--grove);
  color: #f1f3e9;
}
.terminal .bar {
  display: flex;
  gap: 4px;
  padding: 10px 14px 0;
}
.terminal button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 14px;
  border-bottom: 2px solid transparent;
  color: #bcc5a4;
  font-size: 15px;
  font-weight: 650;
}
.terminal button:hover {
  color: #fff;
}
.terminal button:focus-visible,
.terminal pre:focus-visible {
  outline-color: var(--sun);
  outline-offset: -3px;
}
.terminal [aria-pressed='true'] {
  border-color: var(--sun);
  color: #fff;
}
.terminal .copy {
  margin-left: auto;
}
.terminal pre {
  min-height: 218px;
  margin: 0;
  padding: 24px 28px 32px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: clamp(14px, 1.3vw, 17px);
  line-height: 1.9;
}
.hosts {
  grid-column: 1 / -1;
}
.hosts ul {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 12px;
  margin-top: 18px;
}
.hosts a {
  display: flex;
  align-items: center;
  min-height: 56px;
  padding: 0 18px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--card);
  font-size: 16px;
  font-weight: 650;
}
.hosts a:hover {
  border-color: var(--leaf);
  color: var(--leaf);
}

footer {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr 1fr;
  gap: 40px 32px;
  padding: 64px var(--edge) 56px;
  background: var(--grove);
  color: #fff;
  font-size: 16px;
}
footer p {
  max-width: 22em;
  margin-top: 14px;
  color: #bcc5a4;
}
footer h2 {
  margin-bottom: 6px;
  font-size: 16px;
  letter-spacing: 0;
}
footer nav a {
  display: block;
  padding: 6px 0;
  color: #d3dabf;
}
footer nav a:hover {
  color: #fff;
}
footer a:focus-visible {
  outline-color: var(--sun);
}

@media (max-width: 959px) {
  .month,
  .sources,
  .path,
  .run,
  .desk {
    grid-template-columns: 1fr;
  }
  .desk h3 {
    padding: 28px 0 8px;
  }
  .desk button {
    min-height: 58px;
    padding-inline: 0;
    border-top: 1px solid var(--line);
    border-radius: 0;
  }
  .desk [aria-expanded='true'] {
    background: none;
  }
  .desk button svg {
    display: block;
  }
  .desk [aria-expanded='true'] svg {
    transform: rotate(180deg);
  }
  .answer {
    grid-row: auto;
    grid-column: 1;
    height: auto;
    padding: 0 0 28px;
    background: none;
  }
  .picture {
    max-height: 520px;
    margin-block: 8px 0;
    padding-block: 0;
    overflow: hidden;
    border-radius: 16px;
  }
  .path .says {
    padding-bottom: 0;
  }
  .phone {
    height: 460px;
  }
  .hosts ul {
    grid-template-columns: 1fr 1fr;
  }
}
@media (max-width: 640px) {
  .name {
    min-height: 2.8em;
    line-height: 1.4;
  }
  .actions,
  .actions .button {
    width: 100%;
    justify-content: center;
  }
  .poster {
    aspect-ratio: 10 / 13;
  }
  .start {
    display: none;
  }
  .poster .wide {
    display: none;
  }
  .poster .tall {
    display: block;
  }
  .stage {
    --rise: 104px;
    --sun-size: 176px;
  }
  .dawn {
    right: 50%;
    margin-right: calc(var(--sun-size) / -2);
  }
  footer {
    grid-template-columns: 1fr 1fr;
  }
  .about {
    grid-column: 1 / -1;
  }
  footer nav a {
    padding: 9px 0;
  }
}
</style>
