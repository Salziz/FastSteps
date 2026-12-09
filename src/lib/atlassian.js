'use strict';
// Jira and Confluence calls, made as the app.
const api = require('@forge/api');
const { route } = api;

async function jira(method, path, body) {
  const res = await api.asApp().requestJira(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  if (!res.ok) throw new Error(`Jira ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// --- Atlassian Document Format helpers ---
const t = (text, marks) => ({ type: 'text', text: String(text), ...(marks ? { marks } : {}) });
const p = (...content) => ({ type: 'paragraph', content: content.map((c) => (typeof c === 'string' ? t(c) : c)) });
const cell = (text, header) => ({ type: header ? 'tableHeader' : 'tableCell', content: [p(text == null ? '-' : String(text))] });
const table = (head, rows) => ({ type: 'table', content: [{ type: 'tableRow', content: head.map((h) => cell(h, true)) }, ...rows.map((r) => ({ type: 'tableRow', content: r.map((c) => cell(c)) }))] });
const doc = (...content) => ({ type: 'doc', version: 1, content });

async function createIssue({ projectKey, issueType, summary, description, labels = ['faststeps'], duedate }) {
  const fields = { project: { key: projectKey }, issuetype: { name: issueType }, summary: summary.slice(0, 250), description, labels };
  if (duedate) fields.duedate = duedate;
  try {
    return await jira('POST', route`/rest/api/3/issue`, { fields });
  } catch (e) {
    if (duedate && /duedate/i.test(e.message)) { delete fields.duedate; return jira('POST', route`/rest/api/3/issue`, { fields }); }
    throw e;
  }
}

const comment = (issueKey, ...blocks) => jira('POST', route`/rest/api/3/issue/${issueKey}/comment`, { body: doc(...blocks) });
const getIssue = (issueKey) => jira('GET', route`/rest/api/3/issue/${issueKey}?fields=summary,description,duedate,status,labels`);
const addLabel = (issueKey, label) => jira('PUT', route`/rest/api/3/issue/${issueKey}`, { update: { labels: [{ add: label }] } });

// Plain text out of an ADF description.
function adfText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return node.text || '';
  const inner = (node.content || []).map(adfText).join(node.type === 'doc' ? '\n' : '');
  return ['paragraph', 'listItem', 'heading', 'tableRow'].includes(node.type) ? `${inner}\n` : inner;
}

// --- Confluence ---
async function conf(method, path, body) {
  const res = await api.asApp().requestConfluence(path, {
    method,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Confluence ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function upsertPage(spaceKey, title, storageHtml) {
  const spaces = await conf('GET', route`/wiki/api/v2/spaces?keys=${spaceKey}`);
  const space = spaces.results && spaces.results[0];
  if (!space) throw new Error(`Confluence space ${spaceKey} not found`);
  const found = await conf('GET', route`/wiki/api/v2/spaces/${space.id}/pages?title=${title}&body-format=storage`);
  const page = found.results && found.results[0];
  const body = { representation: 'storage', value: storageHtml };
  if (page) {
    return conf('PUT', route`/wiki/api/v2/pages/${page.id}`, { id: page.id, status: 'current', title, body, version: { number: page.version.number + 1, message: 'Updated by FastSteps Procurement Desk' } });
  }
  return conf('POST', route`/wiki/api/v2/pages`, { spaceId: space.id, status: 'current', title, body });
}

module.exports = { jira, createIssue, comment, getIssue, addLabel, adfText, upsertPage, adf: { t, p, table, doc } };
