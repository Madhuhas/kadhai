import { RESUME_VIEWER } from './resumeViewer.js';

/**
 * The Job hunt kit: a folder set up like a working resume system. The person keeps the truth about
 * themselves in profile.md and their standing rules in rules.md, pastes each job ad into jd.md, and
 * saving it makes the Career coach tailor a resume into output/<Company>_<Role>_<date>/.
 *
 * Built for few tokens: resumes are Markdown (resume.html gives them their look, with no model), the
 * files the agents read are kept short, and a cover letter is written only when jd.md asks for one.
 */

const JD_TEMPLATE_MARK = 'Paste the job ad below this line';
const JD_TEMPLATE_END = 'The Tailor on save flow starts by itself.';
// The ad is pasted when something follows the template's last line (as the file asks), or the person
// replaced the template altogether. A real save showed why: "not_contains the mark" was false for an
// ad pasted below the line, as the file tells you to, and the flow never ran (2026-12-03).
export const AD_PASTED = [
  { left: "{{ node('Job ad') }}", op: 'matches', value: 'starts by itself\\.\\s*\\S' },
  { left: "{{ node('Job ad') }}", op: 'not_contains', value: JD_TEMPLATE_MARK },
];
// The first version's filter, put right by applyKit in a folder set up with it.
export const AD_PASTED_V1 = [{ left: "{{ node('Job ad') }}", op: 'not_contains', value: JD_TEMPLATE_MARK }];

const README = `# Job hunt

Your job search, set up so the crew can help without ever making things up.

## The loop

1. Once: fill in **profile.md** with everything true about you. Easiest: attach your resume in the chat
   and send "Fill in profile.md from my attached resume".
2. For each job: paste the ad into **jd.md** (company, role and link at the top) and save.
3. The **Tailor on save** flow sees the change, and the Career coach writes
   \`output/<Company>_<Role>_<date>/\`: \`resume.md\`, \`notes.md\` (what changed, and what the job asks for
   that your profile does not show), and \`cover-letter.md\` if jd.md says \`Cover letter: yes\`.
   It also adds a line to **applications.md**.
4. A Word file appears beside every resume and cover letter by itself (\`Your_Name_Resume.docx\`,
   \`Your_Name_Cover_Letter.docx\`): one column, plain text, the way job sites and their screening software
   read best. Upload that one.
5. For a PDF, open **resume.html** in Kadhai's browser tab and press *Save as PDF*. Type another path
   (like \`output/Acme_Developer_2026-12-02/resume.md\`) to see that one.

## The files

| File | What it is |
|---|---|
| profile.md | The whole truth about you: every job, project, skill, degree. Broader than any one resume. Only you add to it. |
| rules.md | Your standing rules for tailoring. Change them any time; the crew reads them every time. |
| resume.md | Your main resume, in the layout resume.html shows. Tailored versions copy its layout. |
| jd.md | The job you are applying to now. Overwritten for each job. |
| applications.md | One line per application. Update the status as you hear back. **applications.xlsx** beside it is an Excel copy that follows it by itself (change the .md, not the copy). |
| output/ | One folder per application. |

## Find and apply

- Open the **jobs** window (Kadhai's taskbar) and press **Find jobs**. It looks at Tsenta's matches for
  you (when Tsenta is connected), We Work Remotely, Himalayas and Jobicy (searched for your roles) and
  Hacker News "Who is hiring", and adds what is new to \`jobs/found.md\`, best fit first. No model, so no
  tokens. It follows profile.md, read afresh on every search: Target roles (or your past job titles)
  unless you type keywords, Skills (each job says which of yours it names), the Location line (posts
  elsewhere, and remote posts open only to other countries, are left out: name your country there) and
  the level (a junior is not shown senior posts, and the other way round).
- Applied on a company's own site? Press **I applied**: the job is marked and gets a row in
  applications.md. With Tsenta connected, tick jobs and press **Apply to selected**: Kadhai shows you the
  list and applies only after you say yes. It never approves a tailored resume for you: that stays
  yours, in Tsenta.

## Also here

- **Morning job alerts** (a flow, off until you switch it on in the flows window): every morning it
  reads profile.md, checks three public job boards and lists the postings that fit in \`jobs/alerts.md\`.
- The **Career coach** agent, with the resume, cover letter and interview skills switched on. Ask it
  anything: interview practice for a job, a follow-up email, what to learn next.
- Connections: **Tsenta** (in Connect) can search and apply for jobs for you, with your sign-in.
`;

const RULES = `# Rules

The crew reads this before every tailoring. Keep it short: every line is sent to the model.

- Never invent an employer, title, date, degree, number or skill. Everything comes from profile.md.
- Reword, reorder, cut and re-angle real experience toward the job freely.
- Use the job ad's own words for skills I really have; never stuff keywords.
- One page unless the job is better served by two.
- Plain single column, standard section names, dates on the same line as the entry.
- If the job's core requirement is something I have not done, say so in notes.md; do not hide it.
`;

const PROFILE = `# Profile

<!-- The whole truth about you, broader than any single resume. Tailoring takes facts only from here.
     Fill it in yourself, or attach your resume in the chat and ask: "Fill in profile.md from my attached resume". -->

## Contact
Name:
Email:
Phone:
Location (and remote / relocation):
Links (LinkedIn, GitHub, portfolio):

## Target roles
<!-- One per line, for example: Junior React Developer. Find jobs searches for these. -->

## Experience
<!-- Every job: title, company, place, dates, then everything you really did there (more than fits on a resume). -->

## Projects

## Skills

## Education

## Certifications

## Other (volunteering, languages, awards)
`;

const RESUME = `# Your Name
City, Country | you@example.com | +1 555 0100 | [LinkedIn](https://www.linkedin.com/) | [GitHub](https://github.com/)

## Summary
Two lines on who you are and what you are looking for.

## Skills
**Languages:** ...
**Tools:** ...

## Experience
### Job Title, Company | Jan 2024 - Present
- Started with a verb: what you did and what changed because of it.
- One line per bullet, the most relevant first.

## Projects
### Project name | 2024
- What it does, what you built, with what.

## Education
### Degree, University | 2020 - 2024
`;

const JD = `Company:
Role:
Link:
Cover letter: no

${JD_TEMPLATE_MARK} and save. ${JD_TEMPLATE_END}
`;

const APPLICATIONS = `# Applications

| Date | Company | Role | Link | Status | Next step |
|---|---|---|---|---|---|
`;

const COACH_INSTRUCTIONS = `You help one person get a job, in a folder set up for it.
- Facts come only from profile.md. Never invent an employer, title, date, degree, number or skill.
- Follow rules.md; it holds the person's standing rules.
- A resume is Markdown in the layout of resume.md: "# Name", a contact line, "## Section", "### Title, Company | Dates", "- " bullets. No HTML, no tables.
- A tailored resume goes in output/<Company>_<Role>_<YYYY-MM-DD>/resume.md (letters, digits and _ in the folder name), with notes.md beside it: what you changed and why, and every requirement of the ad that profile.md does not show.
- A cover letter (only when asked) is cover-letter.md in the same folder, under 300 words, specific to the company.
- Keep files short; the person reads them.`;

const n = (id, type, x, y, config, extra = {}) => ({ id, type, x, y, config, ...extra });
const w = (from, to, port = 'out') => ({ from, to, port });

/** The flows, given the id of the agent that should do the tailoring. */
function flows(coach) {
  return [
    {
      name: 'Tailor on save',
      description: 'When jd.md is saved with a job ad in it, the Career coach tailors a resume into output/.',
      tags: ['jobs'],
      enabled: true,
      nodes: [
        n('t', 'trigger', 40, 120, { kind: 'file', path: 'jd.md' }),
        n('ad', 'file', 300, 120, { op: 'read', path: 'jd.md', content: '' }, { name: 'Job ad' }),
        // No model call for the template itself, or for an ad that was never pasted.
        n('ok', 'filter', 560, 120, { conditions: AD_PASTED, combine: 'or' }, { name: 'Ad pasted?' }),
        n('a', 'agent', 820, 120, {
          text:
            'A new job ad is in jd.md. Following rules.md, and with facts only from profile.md, tailor resume.md to it: write output/<Company>_<Role>_{{ today }}/resume.md and notes.md, taking Company and Role from jd.md. ' +
            'If jd.md says "Cover letter: yes", also write cover-letter.md there. ' +
            'Then append one row to the table in applications.md: | {{ today }} | Company | Role | [link](the Link from jd.md) | tailored | apply |',
          agent: coach,
        }, { name: 'Tailor' }),
        n('note', 'note', 300, 300, { text: 'Paste a job ad into jd.md and save: the resume lands in output/. The filter skips jd.md while it still holds the template, so no tokens are spent on it.', color: '' }, { w: 340, h: 110 }),
      ],
      edges: [w('t', 'ad'), w('ad', 'ok'), w('ok', 'a')],
    },
    {
      // Three public job feeds, checked live 2026-11-01 (the same as the job-alerts example in flowKit.js).
      name: 'Morning job alerts',
      description: 'Every morning: reads profile.md, then three public job boards, and lists the postings that fit in jobs/alerts.md.',
      tags: ['jobs'],
      enabled: false, // profile.md must be filled in first
      nodes: [
        n('t', 'trigger', 40, 120, { kind: 'schedule', schedule: { kind: 'daily', time: '08:00', days: [] } }),
        n('me', 'file', 300, 120, { op: 'read', path: 'profile.md', content: '' }, { name: 'My profile' }),
        n('wwr', 'service', 560, 40, { service: 'rss', action: 'read', credential: '', params: { url: 'https://weworkremotely.com/remote-jobs.rss', limit: '5' } }, { name: 'We Work Remotely' }),
        n('him', 'service', 560, 200, { service: 'rss', action: 'read', credential: '', params: { url: 'https://himalayas.app/jobs/rss', limit: '5' } }, { name: 'Himalayas' }),
        n('jcy', 'service', 820, 120, { service: 'rss', action: 'read', credential: '', params: { url: 'https://jobicy.com/feed/job_feed', limit: '5' } }, { name: 'Jobicy' }),
        n('ai', 'ai', 1080, 120, {
          // Instructions first: the prompt is cut at 12,000 characters and the postings are long.
          prompt:
            "You help someone find a job. From the postings below, keep only those that clearly fit their profile, at most 8, best first. Plain text, no Markdown. For each match, exactly three lines and then a blank line:\nTitle - Company\nWhy: one short reason, from the profile\nthe link\n\nIf none fit, write only: No good matches today.\nNever invent a posting, a company or a detail.\n\nTheir profile:\n{{ node('My profile') }}\n\nThe postings:\n{{ node('We Work Remotely') }}\n{{ node('Himalayas') }}\n{{ node('Jobicy') }}",
          system: '',
          json: false,
          agent: '',
        }, { name: 'Pick the matches' }),
        n('log', 'file', 1340, 120, { op: 'append', path: 'jobs/alerts.md', content: '## {{ today }}\n{{ input }}\n' }, { name: 'Keep a list' }),
        n('note', 'note', 300, 300, { text: 'Switch this on once profile.md is filled in. To get the list on your phone too, add an ntfy node after "Pick the matches".', color: '' }, { w: 340, h: 110 }),
      ],
      edges: [w('t', 'me'), w('me', 'wwr'), w('wwr', 'him'), w('him', 'jcy'), w('jcy', 'ai'), w('ai', 'log')],
    },
  ];
}

export const JOB_HUNT = {
  id: 'job-hunt',
  name: 'Job hunt',
  blurb: 'Resume tailoring that never invents anything: your profile, your rules, one folder per application, job alerts and a Career coach.',
  files: {
    'README.md': README,
    'rules.md': RULES,
    'profile.md': PROFILE,
    'resume.md': RESUME,
    'resume.html': RESUME_VIEWER,
    'jd.md': JD,
    'applications.md': APPLICATIONS,
  },
  agent: {
    name: 'Career coach',
    specialty: 'Resumes, cover letters, interview prep and job applications, only from the facts in profile.md',
    instructions: COACH_INSTRUCTIONS,
    skills: ['resume-tailoring', 'cover-letters', 'interview-practice'],
  },
  flows,
  open: 'README.md',
};
