import { AppRoot, Button, Placeholder } from '@telegram-apps/telegram-ui';

/** Shown in a tab that stopped because the app was opened in a newer one. */
export function OtherTab() {
  return (
    <AppRoot>
      <Placeholder
        header="Open in another tab"
        description="Seller Swipe works in one tab at a time, so your choices don’t get overwritten. Everything here is saved."
        action={<Button onClick={() => window.location.reload()}>Use it here</Button>}
      />
    </AppRoot>
  );
}
