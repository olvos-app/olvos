<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The website's front page: the live demo (demo/), one change explained, and the questions Olvos answers. Its pictures
     are the app itself with sample data (scripts/screenshots.mjs). -->
<script setup>
import { ArrowRight, Check, ChevronDown, Copy, Maximize2, Play } from '@lucide/vue';
import { withBase } from 'vitepress';
import { nextTick, ref, shallowRef } from 'vue';

import Shot from './Shot.vue';

const REPOSITORY = 'https://github.com/olvos-app/olvos';
/** Outside VitePress's own pages, so links to it need a target or its router would look for a page. */
const DEMO = withBase('/demo/');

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

/** An example month, in the order it adds up: each step starts where the one before it ended. */
const STEPS = [
  { name: 'You saved', amount: 2580, from: 0, to: 2580, kind: 'saved' },
  { name: 'Dividends paid', amount: 110, from: 2580, to: 2690, kind: 'earned' },
  { name: 'Markets fell', amount: -740, from: 1950, to: 2690, kind: 'lost' },
  { name: 'Your wealth grew', amount: 1950, from: 0, to: 1950, kind: 'total' },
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
        shot: 'sits',
        alt: 'Investments, cash, other assets and debts',
        open: 'overview',
      },
      {
        ask: 'Where did the money go?',
        says: 'Each category against your own usual month, so the odd one stands out.',
        shot: 'usual',
        alt: 'Spending by category, each marked with its usual amount',
        open: 'cash-flow',
      },
      {
        ask: 'Which bills are coming?',
        says: 'Found from their rhythm, with price rises pointed out.',
        shot: 'recurring',
        alt: 'Recurring payments with their next dates',
        open: 'cash-flow',
      },
    ],
  },
  {
    name: 'Investments',
    questions: [
      {
        ask: 'What do I own, across everything?',
        says: 'Stocks, ETFs, funds, bonds, crypto and metals from every broker, in one list.',
        shot: 'holdings',
        alt: 'A list of holdings with value, gain and share',
        open: 'investments',
      },
      {
        ask: 'Am I good, or was it the market?',
        says: 'Returns by day, month and year, without the money you added, and against an index.',
        shot: 'days',
        alt: 'A month’s calendar with each day’s gain or loss',
        open: 'investments',
      },
      {
        ask: 'How far could it fall?',
        says: 'How far it fell before, how long that lasted, and what it leans on.',
        shot: 'risk',
        alt: 'The biggest fall, yearly swings and days below the high',
        open: 'investments',
      },
      {
        ask: 'What do my shares pay me?',
        says: 'What was paid, who paid it, and what to expect.',
        shot: 'dividends',
        alt: 'Dividends by month and by payer',
        open: 'investments',
      },
    ],
  },
  {
    name: 'What’s next',
    questions: [
      {
        ask: 'Where will I be in twenty years?',
        says: 'Growth, retirement, goals and debts, from your own numbers and three cases.',
        shot: 'growth',
        alt: 'A balance growing over twenty years in three cases',
        open: 'planning',
      },
      {
        ask: 'Should I rent or buy?',
        says: 'Or invest or repay. Both sides with your own assumptions, and what would change the answer.',
        shot: 'rent',
        alt: 'Buying a home compared with renting and investing',
        open: 'planning',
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

const SOURCES = [
  ['Banks and cards', 'Europe, the US and Canada, Latin America, Africa, Australia and Asia'],
  ['Brokers', 'Interactive Brokers, eToro, Trading 212, Alpaca, tastytrade, Questrade, and more through SnapTrade'],
  ['Crypto', 'Binance, Coinbase, Kraken, OKX, Bybit, and wallets by public address'],
  ['Files', 'OFX, QFX, QIF, CAMT.053 and any bank’s CSV'],
  ['By hand', 'A home, a car, gold, a pension or a loan'],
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
        <div class="intro">
          <p>
            Olvos brings your banks, brokers, crypto and everything else you own onto a server of your own. It’s free
            and open source.
          </p>
          <div class="actions">
            <a class="button sun" :href="DEMO" target="_self" @click="tryHere">Try the live demo</a>
            <a class="button" href="#run">Install Olvos</a>
          </div>
        </div>
      </section>

      <div ref="stage" class="stage">
        <iframe v-if="running" :src="DEMO" title="Olvos, running with sample data"></iframe>
        <a v-else class="poster" :href="DEMO" target="_self" @click="tryHere">
          <span class="wide"
            ><Shot name="overview" alt="Olvos’s Overview on a computer" :width="2560" :height="1600"
          /></span>
          <span class="tall"
            ><Shot name="overview-phone" alt="Olvos’s Overview on a phone" :width="780" :height="1688"
          /></span>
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
              <span>{{ s.name }}</span>
              <strong>{{ euros(s.amount) }}</strong>
              <span class="track" aria-hidden="true">
                <i :style="{ left: share(s.from), width: share(s.to - s.from) }"></i>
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
                <a class="more" :href="`${DEMO}#/${q.open}`" target="_self"
                  >See it in the demo<ArrowRight :size="17" aria-hidden="true"
                /></a>
                <div class="picture"><Shot :name="q.shot" small :alt="q.alt" /></div>
              </div>
            </template>
          </template>
        </div>
      </section>

      <section class="sources">
        <div>
          <h2>Bring what you have</h2>
          <p>
            Link an account, import a file or type a value in. Your history stays, even if a bank only shares months.
          </p>
          <p>Many sources are in beta until people confirm them with real accounts.</p>
          <a class="more" :href="withBase('/sources')"
            >See what each source provides<ArrowRight :size="17" aria-hidden="true"
          /></a>
        </div>
        <dl>
          <div v-for="[kind, names] in SOURCES" :key="kind">
            <dt>{{ kind }}</dt>
            <dd>{{ names }}</dd>
          </div>
        </dl>
      </section>

      <section class="path">
        <h2>It lives on your server, not ours</h2>
        <ol>
          <li>
            <h3>Your banks and brokers</h3>
            <p>
              Olvos can only read: it can’t move money or place a trade. Some connect through a service you sign up
              with.
            </p>
          </li>
          <li class="yours">
            <h3>Your server</h3>
            <p>Everything is kept here, with keys and backups encrypted.</p>
          </li>
          <li>
            <h3>Your screens</h3>
            <p>Computer or phone, behind your password and a second factor.</p>
          </li>
        </ol>
        <p class="aside">
          There is no Olvos account, no telemetry and no ads. Every outside service it can contact is
          <a :href="withBase('/outside-services')">listed</a>, and the
          <a :href="withBase('/security-model')">security model</a> is public.
        </p>
      </section>

      <section id="run" class="run">
        <div class="says">
          <h2>Yours in one command</h2>
          <p>
            Run this, then open <strong>127.0.0.1:5173</strong>. It starts with sample data, so nothing is at stake.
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
        <p class="aside">
          Olvos is in beta: keep backups and read the <a :href="withBase('/known-limits')">known limits</a>. You can
          <a :href="withBase('/data-export')">export everything</a> whenever you like, in a documented format.
        </p>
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
  --page: #ffffff;
  --tint: #edf1e1;
  --line: #d5dbc4;
  --ink: #1b2010;
  --soft: #555c47;
  --leaf: #4f6b19;
  --clay: #b5522f;
  --edge: max(24px, calc((100vw - 1200px) / 2));
  background: var(--page);
  color: var(--ink);
  font-size: 18px;
  line-height: 1.6;
}
.dark .front {
  --grove: #242d10;
  --page: #13150e;
  --tint: #1e2216;
  --line: #363c28;
  --ink: #f1f3e9;
  --soft: #abb19c;
  --leaf: #b7cc6a;
  --clay: #e58a68;
}
section {
  padding: clamp(88px, 11vw, 152px) var(--edge) 0;
}
h1,
h2 {
  font-weight: 750;
  letter-spacing: -0.04em;
  text-wrap: balance;
}
h1 {
  max-width: 13em;
  font-size: clamp(42px, 6.6vw, 88px);
  line-height: 1;
}
h2 {
  font-size: clamp(31px, 4vw, 52px);
  line-height: 1.08;
}
h3 {
  font-size: 20px;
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

/* The grove: a dark band the app rises out of, as the sun does in the logo. */
.hero {
  padding-top: clamp(48px, 7vw, 104px);
  background: var(--grove);
  color: #fff;
}
.hero a:focus-visible {
  outline-color: #fff;
}
.intro {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  justify-content: space-between;
  gap: 28px 64px;
  margin-top: clamp(28px, 3.4vw, 48px);
}
.intro p {
  flex: 1 1 380px;
  max-width: 31em;
  color: #d3dabf;
  font-size: clamp(18px, 1.5vw, 21px);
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
  padding: clamp(40px, 5vw, 64px) var(--edge) 0;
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
  border-radius: 14px;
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
.month li {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 8px 16px;
  align-items: baseline;
  padding-bottom: 22px;
}
.month li strong {
  font-size: 22px;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.02em;
}
.track {
  position: relative;
  grid-column: 1 / -1;
  height: 34px;
  background: var(--tint);
}
.track i {
  position: absolute;
  inset-block: 0;
  background: var(--leaf);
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
.month .total {
  padding-top: 20px;
  border-top: 2px solid var(--ink);
  font-weight: 700;
}
.total strong {
  font-size: 30px !important;
}
.total i {
  background: var(--ink);
}
figcaption {
  color: var(--soft);
  font-size: 15px;
}

/* A band of its own: the list and its panel read as one piece, the chosen row running into the panel. */
.asks {
  margin-top: clamp(88px, 11vw, 152px);
  padding-block: clamp(64px, 8vw, 112px);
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
  background: var(--page);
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
  border-radius: 14px;
  background: var(--page);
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

.path ol {
  display: grid;
  grid-template-columns: 1fr 1.2fr 1fr;
  gap: 72px;
  margin-top: clamp(32px, 4vw, 52px);
}
.path li {
  position: relative;
  align-content: center;
  padding: 32px;
  border: 1px solid var(--line);
  border-radius: 14px;
}
.path .yours {
  padding-block: 52px;
  border-color: var(--grove);
  background: var(--grove);
  color: #fff;
}
.yours h3 {
  font-size: clamp(26px, 2.6vw, 34px);
}
.yours p {
  color: #d3dabf;
}
.path li p {
  margin-top: 8px;
}
/* What moves, and which way: a line to the next place, with its point. */
.path li + li::before,
.path li + li::after {
  position: absolute;
  top: 50%;
  content: '';
}
.path li + li::before {
  right: calc(100% + 13px);
  width: 46px;
  border-top: 2px solid var(--leaf);
}
.path li + li::after {
  right: calc(100% + 13px);
  width: 11px;
  height: 11px;
  border: solid var(--leaf);
  border-width: 2px 2px 0 0;
  transform: translateY(-4.5px) rotate(45deg);
}

.aside {
  max-width: 44em;
  margin-top: 32px;
}

.sources {
  display: grid;
  grid-template-columns: 5fr 6fr;
  gap: 40px clamp(40px, 7vw, 104px);
}
.sources p {
  max-width: 30em;
  margin-top: 18px;
}
.sources .more {
  margin-top: 14px;
}
.sources dl {
  margin: 0;
}
.sources dl div {
  display: grid;
  grid-template-columns: 9em 1fr;
  gap: 4px 24px;
  padding: 20px 0;
  border-bottom: 1px solid var(--line);
}
.sources dl div:first-child {
  padding-top: 10px;
}
.sources dl div:last-child {
  border: 0;
}
.sources dt {
  font-weight: 700;
}
.sources dd {
  margin: 0;
  color: var(--soft);
}

.run {
  padding-bottom: clamp(88px, 11vw, 152px);
}
.says strong {
  color: var(--ink);
}
.terminal {
  margin-top: clamp(28px, 3.4vw, 44px);
  overflow: hidden;
  border-radius: 14px;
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
  margin-top: 44px;
}
.hosts ul {
  display: flex;
  flex-wrap: wrap;
  gap: 0 32px;
  margin-top: 8px;
}
.hosts a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--leaf);
  font-weight: 650;
}
.hosts a:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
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
  .path ol {
    grid-template-columns: 1fr;
    gap: 56px;
  }
  .path li,
  .path .yours {
    padding-block: 28px;
  }
  .path li + li::before {
    top: auto;
    right: 50%;
    bottom: calc(100% + 11px);
    width: 0;
    height: 34px;
    border: 0;
    border-left: 2px solid var(--leaf);
  }
  .path li + li::after {
    top: auto;
    right: calc(50% - 4.5px);
    bottom: calc(100% + 12px);
    transform: rotate(135deg);
  }
}
@media (max-width: 640px) {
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
  .sources dl div {
    grid-template-columns: 1fr;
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
