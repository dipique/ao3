<script setup lang="ts">
</script>

<template>
  <OptionCategory
    anchor="lists"
    title="Lists"
    subtitle="Saved searches that enable central one-stop review, offline reading, and advanced filtering."
    icon="i-mdi-format-list-bulleted"
    jobs
  >
    <OptionSubsection
      anchor="review"
      title="Review"
      subtitle="Make sure you don't miss a thing in your tracked lists."
    >
      <OptionRowTrackedLists />
    </OptionSubsection>

    <OptionSubsection
      anchor="saved-lists"
      title="Saved lists"
      :strong="['Saved', 'Offline copy', 'Tracked']"
      subtitle="All your lists. Saved lists are created automatically when you search something AO3 doesn't natively support (like non-canonical tags). Tracked lists are tracked by you for personal review."
    >
      <SavedLists />
    </OptionSubsection>

    <OptionSubsection
      anchor="user-profile-lists"
      title="User profile lists"
      subtitle="AO3 built-in lists from your profile."
    >
      <ProfileLists />
    </OptionSubsection>

    <OptionSubsection
      anchor="offline-reading"
      title="Offline reading"
      subtitle="Save a works list as one self-contained HTML file — readable anywhere, including mobile devices. These offline archives also include limited ability to track and export updates that can be imported from this extension (useful for travel)."
    >
      <SiteExportChanges />
      <SiteExportCache />
      <OptionRow
        anchor="cache-comments"
        title="Save comments with cached works"
        subtitle="Cache work comments and under the work in an offline copy. If works have already been cached, this will trigger a re-cache."
      >
        <OptionSwitch option-id="cacheComments" />
      </OptionRow>
      <OptionRow
        anchor="opportunistic-cache"
        title="Opportunistically cache work text"
        subtitle="Cache a work text when you open it if the list is tracked. Only works if the entire work is visible on the page."
      >
        <OptionOpportunisticCache />
      </OptionRow>
      <OptionRow
        anchor="opportunistic-blurbs"
        title="Opportunistically update blurbs"
        subtitle="Update cached blurbs (tags, metadata) when you visit works."
      >
        <OptionSwitch option-id="opportunisticBlurbs" />
      </OptionRow>
      <OptionRow
        anchor="cache-state-button"
        title="Cache button beside titles"
        subtitle="A download icon before each work's title shows whether its blurb and text are cached. Click it to cache the blurb, again to cache the text, and again to remove both."
      >
        <OptionSwitch option-id="cacheStateButton" />
      </OptionRow>
      <OptionRow
        anchor="prune-orphaned-blurbs"
        title="Discard unneeded blurbs automatically"
        subtitle="When a blurb is no longer needed for a tracked or cached list, delete it from cache."
      >
        <OptionSwitch option-id="pruneOrphanedBlurbs" />
      </OptionRow>
    </OptionSubsection>
  </OptionCategory>
</template>
