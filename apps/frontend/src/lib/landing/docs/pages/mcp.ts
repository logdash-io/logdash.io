import type { DocPage } from '$lib/landing/guides/documentation.data';

export const page: DocPage = {
  path: '/docs/mcp',
  title: 'MCP server',
  metaTitle: 'MCP server | Logdash Docs',
  description:
    'Connect Claude Code, Codex, Cursor or any MCP client to Logdash, so your coding agent can read your web analytics and logs, and build insights for you.',
  keywords:
    'logdash mcp, mcp server, web analytics mcp, logs mcp, claude code analytics, cursor mcp, codex mcp',
  blocks: [
    {
      type: 'paragraph',
      text: 'The Logdash MCP server lets your coding agent read your [web analytics](/docs/web-analytics) and logs, and save [insights](/docs/web-analytics/insights) to your dashboard. Ask it questions such as "where do signups come from this month?", "which errors did the desktop app log today?" or "add a funnel from first open to first project, and a weekly cohort table".',
    },
    {
      type: 'paragraph',
      text: 'The server answers at `https://api.logdash.io/mcp` over Streamable HTTP. Agents that support sign-in through the browser need no key. Other agents use a [personal API key](/docs/api-keys).',
    },
    { type: 'heading', text: 'Connect your agent' },
    {
      type: 'code-group',
      items: [
        {
          title: 'Claude Code',
          language: 'bash',
          code: 'claude mcp add --transport http logdash https://api.logdash.io/mcp',
        },
        {
          title: 'Codex',
          language: 'text',
          code: `# ~/.codex/config.toml
[mcp_servers.logdash]
url = "https://api.logdash.io/mcp"
bearer_token_env_var = "LOGDASH_PERSONAL_KEY"`,
        },
        {
          title: 'Cursor',
          language: 'json',
          code: `{
  "mcpServers": {
    "logdash": {
      "url": "https://api.logdash.io/mcp",
      "headers": { "Authorization": "Bearer \${env:LOGDASH_PERSONAL_KEY}" }
    }
  }
}`,
        },
      ],
    },
    { type: 'heading', text: 'Sign in through the browser', level: 3 },
    {
      type: 'paragraph',
      text: 'On first use, Claude Code opens a Logdash consent page that names the agent and what it asks for: **Read your analytics**, or **Read your analytics and manage your saved insights**, and **Read your logs**. Keep **All domains**, or choose **Selected domains** and check the ones the agent may see. Then press **Approve** to connect, or **Decline**.',
    },
    {
      type: 'list',
      items: [
        'The agent gets a key labelled `MCP (<client>)` in your [API keys](/docs/api-keys). It reaches every domain you are a member of, or only the ones you selected.',
        'The key expires after 30 days. Then you approve the agent again.',
        'To disconnect the agent, revoke its key in **API keys**.',
      ],
    },
    { type: 'heading', text: 'Use a personal API key', level: 3 },
    {
      type: 'paragraph',
      text: 'For Codex, Cursor and other clients, [create a personal API key](/docs/api-keys#create-a-key) and keep it in `LOGDASH_PERSONAL_KEY`. Set **Web analytics** to **Read** so the agent can only read, or to **Write** so it can also save, change and remove insights. Set **Logs** to **Read** so it can search your logs. Under **Access**, pick the domains or services the agent may see.',
    },
    { type: 'heading', text: 'Tools' },
    {
      type: 'paragraph',
      text: 'The agent calls `describe` first, to get the IDs of your domains and services and the names of your events. `logs_search` takes the `projectId` of a service, and the other tools take a domain ID. Most tools take a number of days, cut to the retention of your plan. The analytics tools return short summaries, never raw events.',
    },
    {
      type: 'table',
      headers: ['Tool', 'What it returns'],
      rows: [
        [
          '`describe`',
          'With **Web analytics: Read**, the domains the key reaches, with their sites, goals, saved insights and retention, and the custom events with their counts and property keys. With **Logs: Read**, the services whose logs the key reaches, with their IDs and log retention.',
        ],
        [
          '`overview`',
          'Visits, people, pageviews, bounce rate, session length and conversion to your saved goals against the period before, with the top 5 of every breakdown, each saved goal and the top 5 other custom events.',
        ],
        [
          '`breakdown`',
          'Visits and events by one dimension, such as sources, campaigns, pages or countries.',
        ],
        [
          '`person_funnel`',
          'How many visitors or signed-in users went through pages and goals in order.',
        ],
        [
          '`events_funnel`',
          'Event counts for each step, with conversion and drop-off.',
        ],
        [
          '`trend`',
          'Event counts, or distinct people, per day, week or month, for up to 5 series. A series can have its own `label` and `bucket`, and `measure` set to `people` counts the users who sent it.',
        ],
        [
          '`distribution`',
          'A histogram of a numeric event property, with its mean and median. With `measure` set to `people`, it bins how many distinct days each user sent the event in the period, such as an L30 chart from a daily event, and needs no `property`.',
        ],
        [
          '`cohort_table`',
          'Cohorts by a date property, with the share of each cohort that sent each later event.',
        ],
        [
          '`retention`',
          'Retention, daily and monthly active users and comebacks of signed-in users.',
        ],
        [
          '`list_insights`',
          'The views of the dashboard, and its saved insights in order, each with its view, hidden flag and grid cell.',
        ],
        [
          '`run_insight`',
          'The current result of one saved insight, or of each tab of a tabbed insight.',
        ],
        [
          '`create_insight`',
          'Adds an insight to the end of the dashboard, up to 50 per domain, in the view you name. Needs **Write**.',
        ],
        [
          '`update_insight`',
          'Replaces the setup of an insight. Its view, hidden flag and grid cell stay as they are unless you pass them. Needs **Write**.',
        ],
        [
          '`reorder_insights`',
          'Sets the order of the insights, and the view, hidden flag and grid cell of any of them, in one call. Needs **Write**.',
        ],
        [
          '`set_views`',
          'Replaces the views of the dashboard. Needs **Write**.',
        ],
        ['`delete_insight`', 'Removes an insight. Needs **Write**.'],
        [
          '`logs_search`',
          'The logs of one service, newest first, each with its time, level, namespace and full message. Filter by `level`, by an exact `namespace` or a `namespacePrefix` such as `desktop@` for every version, and by the words of `query`. Pass `nextCursor` back as `cursor` to read older logs. Needs **Logs: Read**.',
        ],
      ],
    },
    {
      type: 'paragraph',
      text: 'The agent sees only the tools its scopes allow. With **Web analytics: Read** only, it does not see the tools that need **Write**. Without **Logs: Read**, it does not see `logs_search`.',
    },
    { type: 'heading', text: 'Lay out a dashboard' },
    {
      type: 'paragraph',
      text: 'A dashboard has views, and each view lays out its cards on a grid. The agent reads the IDs of the views with `list_insights`, and sets the layout with `set_views`, `create_insight`, `update_insight` and `reorder_insights`.',
    },
    {
      type: 'list',
      items: [
        '`set_views` takes the whole list of views, and the first one opens by default. Pass the ID of an existing view to keep or rename it, and leave the ID out to add one. A view with `traffic` set to `true` shows the built-in traffic cards, and no other view does. The cards of a removed view move to the first view, and cards stay in their view when the views change order.',
        'Pass `version`, the `viewsVersion` from `list_insights`, to `set_views`. The call then fails when someone changed the views after you read them, instead of replacing their change.',
        'An insight takes a `view` ID, `hidden` to hide the card, and a `grid` cell. An insight without a view shows in the first view.',
        'A `grid` cell is `x`, `y`, `w` and `h`. The grid has 12 columns: `x` is the first column from 0, and `w` is 3 to 12 columns, with `x + w` at most 12. `y` and `h` count rows of 40 pixels, and `h` is 4 to 24 rows. Cards float up to fill empty space, so `y` only orders the cards in a column. An insight without a cell goes to the end of its view with the default size of its type.',
        'To lay out a whole view, pass the `grid` of every card of the view to `reorder_insights` in one call.',
        'To change the placement of insights, pass `placements` to `reorder_insights`. It changes only the insights it lists, and leaves a field alone when you omit it. A `null` clears the field.',
        'A tabbed insight has the type `tabs` and 2 to 6 chart setups in `tabs`. The title of each tab is its label.',
      ],
    },
    { type: 'heading', text: 'Compare products in one chart' },
    {
      type: 'paragraph',
      text: 'Each trend series takes a `label` and a `bucket` of `day`, `week` or `month`, so one chart can show the daily, weekly and monthly lines of several apps. Set `measure` to `people` to count the distinct users who sent the event, by the `userId` of the event. The three series are then the daily, weekly and monthly active users of an app. See [Events from your apps](/docs/web-analytics/app-events) for `userId`.',
    },
    {
      type: 'list',
      items: [
        'Series with different buckets share a day axis, and a series repeats its count on each day of its bucket. The result says which `bucket` each series counts per.',
        '`total` is what a series counted in the period. It is not the sum of the repeated counts. For people it is the distinct people of the whole period.',
        'An event without a `userId` is not a person. An app that sends no `userId` can send a marker once per active day with the properties `week_first` and `month_first`, and the weekly and monthly series count its events with a filter on them. See [Insights](/docs/web-analytics/insights) for the markers.',
        'The `bucket` of the insight is the bucket of every series that has none of its own.',
      ],
    },
    { type: 'heading', text: 'Measure a product loop' },
    {
      type: 'paragraph',
      text: 'Funnels, cohorts and event trends count events, so they work for apps that send no user ID. Send each milestone once per install, such as `first_open` and then `first_project`, with a `cohort` property set to the date of the first open. Then ask your agent for a funnel of the milestones and a weekly cohort table. See [Insights](/docs/web-analytics/insights) for more patterns.',
    },
  ],
};
