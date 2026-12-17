/*
 * Copyright 2026 Adobe Systems Incorporated
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
/* eslint-disable import/no-unresolved */
import { html, nothing } from 'da-lit';
import { sized } from '../content/record.js';

/**
 * The WKND screens: the site's own markup and class names (wknd-next's AdventuresSection,
 * TrailAlerts, InsightsGrid and TripHero), styled by `wknd-preview.css`. Rendering only.
 */

const LOGO = html`
  <svg viewBox="0 0 33 33" aria-hidden="true"><path fill="currentColor" d="M28,0H5C2.24,0,0,2.24,0,5v23c0,2.76,2.24,5,5,5h23c2.76,0,5-2.24,5-5V5c0-2.76-2.24-5-5-5ZM29,17c-6.63,0-12,5.37-12,12h-1c0-6.63-5.37-12-12-12v-1c6.63,0,12-5.37,12-12h1c0,6.63,5.37,12,12,12v1Z"/></svg>`;

const rich = (blocks) => blocks.map((lines) => html`<p>${lines.map((line, i) => html`${i ? html`<br>` : nothing}${line}`)}</p>`);

const tag = (label) => (label ? html`<span class="tag">${label}</span>` : nothing);

function navbar() {
  return html`
    <header class="navbar">
      <div class="container nav-inner">
        <span class="logo"><span class="nav-logo-icon">${LOGO}</span><span class="logo-text">WKND<br>Adventures</span></span>
        <span class="nav-links" aria-hidden="true"><span>Adventures</span><span>Field notes</span><span>My trip</span></span>
      </div>
    </header>`;
}

function sitePill(siteLabel) {
  return siteLabel ? html`<p class="site-pill">${siteLabel}</p>` : nothing;
}

/** The page around a section: the site's navbar, the section, and where the record came from. */
const page = (content, siteLabel) => html`<div class="site">${navbar()}${content}${sitePill(siteLabel)}</div>`;

const linkedAlert = (name) => (name ? html`
  <div class="adv-alert"><span class="alert-icon" aria-hidden="true">!</span><span>${name}</span></div>` : nothing);

const cta = (view, className) => (view.callToAction ? html`
  <a class=${className} href=${view.ctaUrl || '#'} target="_blank" rel="noopener" @click=${(e) => { if (!view.ctaUrl) e.preventDefault(); }}>${view.callToAction}</a>` : nothing);

function featuredAdventure(view) {
  return html`
    <article class="featured-article adv-featured">
      ${view.image ? html`<div class="featured-article-image"><img src=${sized(view.image, 1200)} alt=${view.imageAlt}></div>` : nothing}
      <div class="adv-featured-body">
        ${tag(view.pretitle)}
        <h3 class="h2-heading">${view.headline}</h3>
        <div class="cf-rich paragraph-lg utility-text-secondary">${rich(view.detail)}</div>
        ${linkedAlert(view.alert)}
        <div class="button-group">${cta(view, 'accent-button')}</div>
      </div>
    </article>`;
}

function adventureCard(view) {
  return html`
    <article class="article-card">
      ${view.image ? html`<div class="article-card-image"><img src=${sized(view.image, 800)} alt=${view.imageAlt}></div>` : nothing}
      <div class="article-card-body">
        ${view.pretitle ? html`<div>${tag(view.pretitle)}</div>` : nothing}
        <h3 class="h4-heading">${view.headline}</h3>
        <div class="cf-rich paragraph-sm utility-text-secondary">${rich(view.detail)}</div>
        ${linkedAlert(view.alert)}
        ${view.callToAction ? html`<div>${cta(view, 'text-button')}</div>` : nothing}
      </div>
    </article>`;
}

/** "Adventures for you": the featured layout, or a card in the site's three-column grid. */
export function adventures({ view, siteLabel }) {
  return page(html`
    <section class="section">
      <div class="container">
        <div class="section-heading">
          <h2 class="h2-heading">Adventures for you</h2>
          <span class="text-button">All adventures</span>
        </div>
        ${view.featured ? featuredAdventure(view) : html`<div class="card-grid">${adventureCard(view)}</div>`}
      </div>
    </section>`, siteLabel);
}

export function alerts({ view, siteLabel }) {
  return page(html`
    <section class="section alerts">
      <div class="container">
        <div class="section-heading"><h2 class="h2-heading">Trail &amp; permit alerts</h2></div>
        <ul class="alert-list">
          <li class="alert">
            <span class="alert-icon" aria-hidden="true">!</span>
            <div>
              <h3 class="alert-title">${view.title}</h3>
              <div class="alert-body">${rich(view.details)}</div>
            </div>
          </li>
        </ul>
      </div>
    </section>`, siteLabel);
}

export function fieldNotes({ view, siteLabel }) {
  return page(html`
    <section class="section secondary-section">
      <div class="container">
        <div class="section-heading"><h2 class="h2-heading">Field notes</h2></div>
        <div class="card-grid">
          <article class="article-card">
            ${view.image ? html`<div class="article-card-image"><img src=${sized(view.image, 800)} alt=${view.imageAlt}></div>` : nothing}
            <div class="article-card-body">
              <div>${tag('Field note')}</div>
              <h3 class="h4-heading">${view.headline}</h3>
              <div class="cf-rich paragraph-sm utility-text-secondary">${rich(view.main)}</div>
            </div>
          </article>
        </div>
      </div>
    </section>`, siteLabel);
}

export function hero({ view, siteLabel }) {
  return page(html`
    <section class="hero-section">
      ${view.image ? html`<div class="hero-bg"><img src=${sized(view.image, 1600)} alt=${view.imageAlt}><div class="overlay"></div></div>` : nothing}
      <div class="hero-content">
        <div class="container">
          ${tag(view.subtitle)}
          <h1 class="hero-title">${view.title}</h1>
          ${view.description ? html`<p class="hero-lead paragraph-xl">${view.description}</p>` : nothing}
          <div class="button-group">
            ${view.ctaLabel ? html`<span class="accent-button">${view.ctaLabel}</span>` : nothing}
            <span class="ghost-button">My trip</span>
          </div>
        </div>
      </div>
    </section>`, siteLabel);
}

/** The template for each page id in `content/config.js`. */
export const SCREENS = {
  adventures, 'adventure-card': adventures, alerts, 'field-notes': fieldNotes, hero,
};
