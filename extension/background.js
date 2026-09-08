// The toolbar button is the only entry point: it tells the content script on
// the Wordle tab to start playing.
chrome.action.onClicked.addListener((tab) => {
  if (!tab.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "start" }).catch(() => {
    // Fires when the button is clicked on a tab that isn't Wordle.
  });
});
