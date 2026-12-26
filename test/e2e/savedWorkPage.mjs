/** A signed-in reader's work page in AO3's shape, on their Marked for Later list or off it. */

export const WORK_ID = '79362971'
export const WORK_URL = `https://archiveofourown.org/works/${WORK_ID}`

/** AO3's `button_to` mark form, as it renders it. */
function markForm(action, label) {
  return `<form class="button_to" method="post" action="/works/${WORK_ID}/${action}"><input type="hidden" name="_method" value="patch"><button type="submit">${label}</button><input type="hidden" name="authenticity_token" value="form-token"></form>`
}

/**
 * A work on the reader's Marked for Later list carries "Mark as Read" both in
 * the header and in the feedback actions at the bottom; any other work has
 * "Mark for Later" in the header and an empty `<li>` at the bottom where the
 * button would go.
 */
export function workPage({ saved, text = '' }) {
  const top = saved ? markForm('mark_as_read', 'Mark as Read') : markForm('mark_for_later', 'Mark for Later')
  const bottom = saved ? markForm('mark_as_read', 'Mark as Read') : ''
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta name="csrf-token" content="page-token"><title>A work</title></head><body class="logged-in">
  <div id="header"><ul class="primary navigation"><li class="dropdown"><a href="/users/me/preferences">Preferences</a></li></ul></div>
  <div id="main" class="works-show">
    <ul class="work navigation actions">
      <li class="mark">${top}</li>
    </ul>
    <div id="workskin">
      <div class="preface group"><h2 class="title heading">A finished one</h2></div>
      <div id="chapters"><div class="chapter" id="chapter-1">${text}</div></div>
    </div>
    <div id="feedback" class="feedback">
      <ul class="actions">
        <li><a href="#main">&#8593; Top</a></li>
        <li><form id="new_kudo" action="/kudos" method="post"><input type="submit" value="Kudos ♥" id="kudo_submit"></form></li>
        <li>${bottom}</li>
        <li><a class="bookmark_form_placement_open" href="#bookmark-form">Bookmark</a></li>
      </ul>
    </div>
  </div>
</body></html>`
}
