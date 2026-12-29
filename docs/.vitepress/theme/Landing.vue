<!-- SPDX-FileCopyrightText: 2026 The Olvos Authors -->
<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- The website's front page. Its pictures are the app itself with sample data (scripts/screenshots.mjs). -->
<script setup>
import {
  ArrowRight,
  ArrowRightLeft,
  Calculator,
  ChartNoAxesCombined,
  Check,
  Copy,
  EyeOff,
  FolderOutput,
  Laptop,
  LayoutDashboard,
  LockKeyhole,
  ScanEye,
  Server,
} from '@lucide/vue';
import { withBase } from 'vitepress';
import { ref, shallowRef } from 'vue';

import Shot from './Shot.vue';

const REPOSITORY = 'https://github.com/olvos-app/olvos';

const VIEWS = [
  {
    name: 'Overview',
    shot: 'overview',
    icon: LayoutDashboard,
    says: 'Your net worth, what moved it, and the one thing to look at next.',
  },
  {
    name: 'Cash flow',
    shot: 'cash-flow',
    icon: ArrowRightLeft,
    says: 'What came in, what went out and what you kept.',
  },
  {
    name: 'Investments',
    shot: 'investments',
    icon: ChartNoAxesCombined,
    says: 'Every holding across every broker, wallet and pension.',
  },
  {
    name: 'Planning',
    shot: 'planning',
    icon: Calculator,
    says: 'What to buy this month, and where your own numbers lead over the years.',
  },
];
const view = shallowRef(VIEWS[0]);

const PROMISES = [
  {
    icon: Server,
    title: 'It runs on your server',
    says: 'Your data stays on a machine you choose. There is no Olvos account.',
  },
  { icon: ScanEye, title: 'It can only read', says: 'No connection can move money or place a trade.' },
  {
    icon: EyeOff,
    title: 'It reports to nobody',
    says: 'No telemetry and no ads. Every service it can contact is listed.',
  },
  {
    icon: LockKeyhole,
    title: 'Keys are encrypted',
    says: 'So are backups. Sign in with two factors or your own identity provider.',
  },
];

const SOURCES = [
  { kind: 'Banks and cards', names: 'Europe, the US and Canada, Latin America, Africa, Australia and Asia' },
  {
    kind: 'Brokers',
    names: 'Interactive Brokers, eToro, Trading 212, Alpaca, tastytrade, Questrade, and more through SnapTrade',
  },
  { kind: 'Crypto', names: 'Binance, Coinbase, Kraken, OKX, Bybit, and wallets by public address' },
  { kind: 'Files', names: 'OFX, QFX, QIF, CAMT.053 and any bank’s CSV' },
  { kind: 'By hand', names: 'A home, a car, gold, a pension or a loan' },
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
        <h1>All your money, in one place.</h1>
        <p class="lead">
          Olvos is a private, open-source finance app that runs on your own server. See what you own, what you spend,
          and why it changed.
        </p>
        <div class="actions">
          <a class="button main" href="#run">Get started</a>
          <a class="button" :href="REPOSITORY">View on GitHub</a>
        </div>

        <div class="views" role="group" aria-label="Show a page of the app">
          <button v-for="v in VIEWS" :key="v.shot" type="button" :aria-pressed="v === view" @click="view = v">
            <component :is="v.icon" :size="17" aria-hidden="true" />{{ v.name }}
          </button>
        </div>
        <div class="stage">
          <Transition name="fade" mode="out-in">
            <div :key="view.shot" class="screens">
              <div class="desktop">
                <Shot :name="view.shot" :alt="`${view.name} on a computer`" :width="2560" :height="1600" />
              </div>
              <div class="phone">
                <span class="island" aria-hidden="true"></span>
                <Shot :name="`${view.shot}-phone`" :alt="`${view.name} on a phone`" :width="780" :height="1688" />
              </div>
            </div>
          </Transition>
        </div>
        <p class="caption">{{ view.says }} Shown with sample data.</p>
      </section>

      <section class="why">
        <div>
          <h2>Know why it changed</h2>
          <p>
            A bigger number isn’t always good news. Olvos splits every change into what you added, what you earned and
            what the markets did, so saving and luck never look the same.
          </p>
          <p>When part of the answer is missing, it says so instead of guessing.</p>
        </div>
        <div class="card-shot">
          <Shot name="changed" small alt="What changed: a start value, each part, and the end value" />
        </div>
      </section>

      <section>
        <h2 class="center">Every part of your finances</h2>
        <div class="bento">
          <article class="wide">
            <h3>Investments</h3>
            <p>Stocks, ETFs, funds, bonds, crypto and metals from every broker, in one list.</p>
            <div class="peek"><Shot name="holdings" small alt="A list of holdings with value, gain and share" /></div>
          </article>
          <article>
            <h3>Spending</h3>
            <p>Each category against your usual month.</p>
            <div class="peek">
              <Shot name="usual" small alt="Spending by category, each marked with its usual amount" />
            </div>
          </article>
          <article>
            <h3>Bills</h3>
            <p>Found from their rhythm, with price rises pointed out.</p>
            <div class="peek"><Shot name="recurring" small alt="Recurring payments with their next dates" /></div>
          </article>
          <article>
            <h3>Net worth</h3>
            <p>Accounts, property, pensions and debts, at your share.</p>
            <div class="peek"><Shot name="sits" small alt="Investments, cash, other assets and debts" /></div>
          </article>
          <article>
            <h3>Planning</h3>
            <p>Growth, retirement, goals and debts, from your own numbers.</p>
            <div class="peek">
              <Shot name="growth" small alt="A balance growing over twenty years in three cases" />
            </div>
          </article>
        </div>
      </section>

      <section>
        <div class="deeper">
          <h2>Start simple, go as deep as you like</h2>
          <p>
            Olvos opens with the essentials. Switch to Advanced and every page has the rest, yours to arrange: returns
            against an index, risk, fees, a trade journal, custom classifications and more.
          </p>
        </div>
        <div class="bento">
          <article>
            <h3>Returns</h3>
            <p>By day, month and year, without the money you added.</p>
            <div class="peek">
              <Shot name="days" small alt="A month’s calendar with each day’s gain or loss" />
            </div>
          </article>
          <article>
            <h3>Risk</h3>
            <p>How far it fell, how long it took, and what it leans on.</p>
            <div class="peek">
              <Shot name="risk" small alt="The biggest fall, yearly swings and days below the high" />
            </div>
          </article>
          <article>
            <h3>Dividends</h3>
            <p>What was paid, who paid it, and what to expect.</p>
            <div class="peek"><Shot name="dividends" small alt="Dividends by month and by payer" /></div>
          </article>
          <article>
            <h3>Decisions</h3>
            <p>Rent or buy, invest or repay, with your own assumptions.</p>
            <div class="peek"><Shot name="rent" small alt="Buying a home compared with renting and investing" /></div>
          </article>
        </div>
      </section>

      <section class="private">
        <div class="panel">
          <h2>Your finances stay yours</h2>
          <ul>
            <li v-for="p in PROMISES" :key="p.title">
              <component :is="p.icon" :size="22" :stroke-width="1.8" aria-hidden="true" />
              <div>
                <h3>{{ p.title }}</h3>
                <p>{{ p.says }}</p>
              </div>
            </li>
          </ul>
          <a class="more" :href="withBase('/security-model')"
            >Read the security model<ArrowRight :size="17" aria-hidden="true"
          /></a>
        </div>
      </section>

      <section class="sources">
        <div>
          <h2>Connect what you have</h2>
          <p>
            Link an account, import a file, or type a value in. Your history stays with you, even if a bank only shares
            a few months.
          </p>
          <p>Many sources are in beta until people confirm them with real accounts.</p>
          <a class="more" :href="withBase('/sources')"
            >See what each source provides<ArrowRight :size="17" aria-hidden="true"
          /></a>
        </div>
        <dl>
          <div v-for="s in SOURCES" :key="s.kind">
            <dt>{{ s.kind }}</dt>
            <dd>{{ s.names }}</dd>
          </div>
        </dl>
      </section>

      <section id="run" class="run">
        <h2 class="center">Run it your way</h2>
        <p class="center">It opens with sample data, so you can look around first.</p>
        <div class="ways">
          <article>
            <h3><Laptop :size="20" aria-hidden="true" />On your computer</h3>
            <p>Run this, then open <strong>127.0.0.1:5173</strong>.</p>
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
                  <component :is="copied ? Check : Copy" :size="15" aria-hidden="true" />{{
                    copied ? 'Copied' : 'Copy'
                  }}
                </button>
              </div>
              <pre tabindex="0"><code>{{ command.lines.join('\n') }}</code></pre>
            </div>
          </article>
          <article>
            <h3><Server :size="20" aria-hidden="true" />Always on</h3>
            <p>At home or hosted, and open on your phone too. Each has a step-by-step guide.</p>
            <ul class="hosts">
              <li v-for="[name, anchor] in HOSTS" :key="name">
                <a :href="withBase(`/deploy#${anchor}`)">{{ name }}<ArrowRight :size="16" aria-hidden="true" /></a>
              </li>
            </ul>
          </article>
        </div>
      </section>

      <section class="open">
        <FolderOutput :size="26" :stroke-width="1.7" aria-hidden="true" />
        <h2>Open source, and never a trap</h2>
        <p>
          Olvos is free software under the AGPL. Export everything whenever you like, in a documented format. It’s in
          beta, so keep backups and read the <a :href="withBase('/known-limits')">known limits</a>.
        </p>
        <div class="actions">
          <a class="button main" href="#run">Get started</a>
          <a class="button" :href="withBase('/deploy')">Read the docs</a>
        </div>
      </section>
    </main>

    <footer>
      <div class="about">
        <img :src="withBase('/olvos-mark.svg')" alt="" width="30" height="30" />
        <strong>Olvos</strong>
        <p>Private, self-hosted personal finance.</p>
      </div>
      <nav v-for="[title, links] in FOOTER" :key="title" :aria-label="title">
        <h2>{{ title }}</h2>
        <a v-for="[text, link] in links" :key="text" :href="to(link)">{{ text }}</a>
      </nav>
      <p class="small">© 2026 The Olvos Authors. AGPL-3.0. Olvos is not financial advice.</p>
    </footer>
  </div>
</template>

<style scoped>
.front {
  --page: #fcfcfa;
  --tint: #f2f2ec;
  --line: #e4e4db;
  --ink: #1a1c17;
  --soft: #5b5f55;
  --olive: #4c5c17;
  --edge: max(24px, calc((100vw - 1136px) / 2));
  background: var(--page);
  color: var(--ink);
  font-size: 17px;
  line-height: 1.6;
}
.dark .front {
  --page: #141412;
  --tint: #1e1e1b;
  --line: #31312c;
  --ink: #f0f0ea;
  --soft: #a9aca1;
  --olive: #c0d070;
}
section {
  padding: clamp(80px, 10vw, 136px) var(--edge) 0;
}
h1,
h2 {
  font-weight: 700;
  letter-spacing: -0.035em;
  text-wrap: balance;
}
h1 {
  font-size: clamp(40px, 5.4vw, 68px);
  line-height: 1.06;
}
h2 {
  font-size: clamp(29px, 3.2vw, 42px);
  line-height: 1.14;
}
h3 {
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.35;
}
p {
  color: var(--soft);
  text-wrap: pretty;
}
.center {
  text-align: center;
}
a:focus-visible,
button:focus-visible,
pre:focus-visible {
  outline: 3px solid var(--olive);
  outline-offset: 3px;
}

.button {
  display: inline-flex;
  align-items: center;
  min-height: 48px;
  padding: 0 24px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--page);
  color: var(--ink);
  font-size: 16px;
  font-weight: 650;
  transition: background-color 0.15s;
}
.button:hover {
  background: var(--tint);
}
.button.main {
  border-color: transparent;
  background: var(--olive);
  color: var(--page);
}
.button.main:hover {
  background: color-mix(in srgb, var(--olive) 86%, var(--ink));
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-top: 32px;
}
.more {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--olive);
  font-weight: 650;
}
.more:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.hero {
  padding-top: clamp(56px, 7vw, 96px);
  text-align: center;
}
.lead {
  max-width: 41em;
  margin: 22px auto 0;
  font-size: clamp(17px, 1.5vw, 20px);
}
.views {
  display: inline-flex;
  gap: 4px;
  margin-top: clamp(44px, 5vw, 64px);
  padding: 5px;
  border-radius: 999px;
  background: var(--tint);
}
.views button {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px;
  border-radius: 999px;
  color: var(--soft);
  font-size: 15px;
  font-weight: 600;
  white-space: nowrap;
}
.views [aria-pressed='true'] {
  background: var(--page);
  box-shadow: 0 1px 4px rgb(26 28 23 / 0.14);
  color: var(--ink);
}
.dark .views [aria-pressed='true'] {
  background: #3a3a34;
}
.stage {
  margin-top: 26px;
}
.screens {
  position: relative;
  padding: 0 clamp(0px, 3vw, 36px) 36px 0;
}
.desktop,
.phone {
  overflow: hidden;
  border: 1px solid var(--line);
  background: var(--tint);
}
.desktop {
  aspect-ratio: 16 / 10;
  border-radius: 16px;
  box-shadow: 0 40px 80px -40px rgb(40 48 16 / 0.35);
}
.phone {
  position: absolute;
  right: 0;
  bottom: 0;
  box-sizing: content-box;
  width: 22%;
  border: 7px solid #1a1c17;
  border-radius: clamp(26px, 3.1vw, 40px);
  box-shadow: 0 30px 60px -20px rgb(26 28 23 / 0.45);
}
/* Room for the status bar, as on a real phone, in the app's own background. */
.phone {
  background: #eeebe1;
}
.island {
  display: block;
  width: 28%;
  height: clamp(8px, 1.15vw, 16px);
  margin: 4.5% auto 1%;
  border-radius: 99px;
  background: #1a1c17;
}
.dark .island {
  background: #000;
}
.dark .phone {
  background: #121311;
  border-color: #3a3a34;
}
.caption {
  margin-top: 28px;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.16s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.why,
.sources {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 40px clamp(40px, 7vw, 96px);
  align-items: center;
}
.why p,
.sources p {
  max-width: 30em;
  margin-top: 18px;
}
.card-shot {
  padding: clamp(18px, 3vw, 40px);
  border-radius: 24px;
  background: var(--tint);
}
.card-shot :deep(.shot) {
  border-radius: 18px;
  box-shadow: 0 18px 40px -24px rgb(40 48 16 / 0.35);
}

.deeper {
  max-width: 40em;
  margin-inline: auto;
  text-align: center;
}
.deeper p {
  margin-top: 18px;
}

.bento {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 20px;
  margin-top: clamp(36px, 4vw, 52px);
}
.bento article {
  grid-column: span 3;
  display: flex;
  flex-direction: column;
  height: 470px;
  padding: 28px 28px 0;
  overflow: hidden;
  border-radius: 24px;
  background: var(--tint);
}
.bento .wide {
  grid-column: 1 / -1;
  height: 740px;
}
.bento p {
  margin-top: 4px;
}
.peek {
  flex: 1;
  min-height: 0;
  margin-top: 24px;
  overflow: hidden;
  border-radius: 18px 18px 0 0;
  box-shadow: 0 18px 40px -20px rgb(40 48 16 / 0.35);
}

.panel {
  padding: clamp(32px, 5vw, 64px);
  border-radius: 28px;
  background: linear-gradient(160deg, #4f5d27, #3a441d);
  color: #fff;
}
.panel ul {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 32px clamp(32px, 5vw, 64px);
  margin: 36px 0;
}
.panel li {
  display: flex;
  gap: 16px;
}
.panel li :deep(svg) {
  flex: none;
  margin-top: 2px;
  color: #f2bf2a;
}
.panel p {
  color: rgb(255 255 255 / 0.82);
}
.panel .more {
  color: #fff;
}

.sources {
  align-items: start;
}
.sources .more {
  margin-top: 22px;
}
.sources dl div {
  padding: 18px 0;
  border-bottom: 1px solid var(--line);
}
.sources dl div:first-child {
  padding-top: 4px;
}
.sources dl div:last-child {
  border: 0;
}
.sources dt {
  font-weight: 700;
}
.sources dd {
  margin: 2px 0 0;
  color: var(--soft);
}

.run {
  scroll-margin-top: 0;
}
.run > p {
  margin-top: 14px;
}
.ways {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 20px;
  margin-top: clamp(32px, 4vw, 48px);
}
.ways article {
  min-width: 0;
  padding: 28px;
  border-radius: 24px;
  background: var(--tint);
}
.ways h3 {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ways p {
  margin-top: 6px;
}
.terminal {
  margin-top: 22px;
  overflow: hidden;
  border-radius: 16px;
  background: #1a1c17;
  color: #f0f0ea;
}
.terminal .bar {
  display: flex;
  gap: 4px;
  padding: 8px;
  border-bottom: 1px solid rgb(255 255 255 / 0.1);
}
.terminal button {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 14px;
  border-radius: 10px;
  color: #b9bcb1;
  font-size: 14px;
  font-weight: 600;
}
.terminal [aria-pressed='true'] {
  background: rgb(255 255 255 / 0.12);
  color: #fff;
}
.terminal .copy {
  margin-left: auto;
}
.terminal pre {
  min-height: 148px;
  margin: 0;
  padding: 20px;
  overflow-x: auto;
  font-family: var(--vp-font-family-mono);
  font-size: 14px;
  line-height: 1.8;
}
.hosts {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
  margin-top: 22px;
}
.hosts a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 0 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--page);
  font-size: 15px;
  font-weight: 600;
}
.hosts a:hover {
  border-color: var(--olive);
}
.hosts :deep(svg) {
  color: var(--soft);
}

.open {
  padding-bottom: clamp(80px, 10vw, 136px);
  text-align: center;
}
.open > :deep(svg) {
  margin: 0 auto 18px;
  color: var(--olive);
}
.open p {
  max-width: 36em;
  margin: 18px auto 0;
}
.open p a {
  color: var(--olive);
  font-weight: 650;
  text-decoration: underline;
  text-underline-offset: 4px;
}

footer {
  display: grid;
  grid-template-columns: 2fr 1fr 1fr 1fr;
  gap: 40px 32px;
  padding: 56px var(--edge) 40px;
  border-top: 1px solid var(--line);
  font-size: 15px;
}
.about strong {
  display: block;
  margin-top: 10px;
  font-size: 18px;
}
footer h2 {
  font-size: 15px;
  letter-spacing: 0;
}
footer nav a {
  display: block;
  padding: 5px 0;
  color: var(--soft);
}
footer nav h2 {
  margin-bottom: 6px;
}
footer nav a:hover {
  color: var(--ink);
}
.small {
  grid-column: 1 / -1;
  font-size: 14px;
}

@media (max-width: 860px) {
  .why,
  .sources,
  .ways {
    grid-template-columns: 1fr;
  }
}
@media (max-width: 640px) {
  .views {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-radius: 26px;
  }
  .views button {
    justify-content: center;
  }
  /* On a phone, the phone is the picture. */
  .desktop {
    display: none;
  }
  .screens {
    padding: 0;
  }
  .phone {
    position: static;
    width: min(270px, 74vw);
    margin: 0 auto;
    border-radius: 38px;
  }
  .panel ul {
    grid-template-columns: 1fr;
  }
  .bento article,
  .bento .wide {
    grid-column: 1 / -1;
    height: 440px;
    padding: 24px 20px 0;
  }
  .ways article {
    padding: 24px 18px;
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
@media (prefers-reduced-motion: reduce) {
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}
</style>
