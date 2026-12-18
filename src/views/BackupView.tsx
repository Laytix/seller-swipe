import { Button, List, Section, Textarea } from '@telegram-apps/telegram-ui';
import { useState } from 'react';
import { clearUndo } from '../lib/actions';
import { backupFileName, makeBackup, restoreBackup } from '../lib/backup';
import { cloudEnabled, cloudEraseAll } from '../lib/cloud';
import { clearPhotos } from '../lib/photos';
import { resetState } from '../lib/store';
import { IN_TG, askConfirm } from '../lib/telegram';
import { useToast } from '../toast';
import type { View } from '../App';

export function BackupView({ go }: { go: (v: View) => void }) {
  const toast = useToast();
  const [out, setOut] = useState('');
  const [info, setInfo] = useState('');
  const [restoreText, setRestoreText] = useState('');

  const copy = async () => {
    const text = JSON.stringify(makeBackup());
    setOut(text);
    const kb = Math.max(1, Math.round(text.length / 1024));
    const longNote = text.length > 4000
      ? ' Telegram splits messages over 4096 characters, so for a backup this size Save as file and send the file to yourself instead.' : '';
    try {
      await navigator.clipboard.writeText(text);
      setInfo(`Copied (${kb} KB). Paste it into Saved Messages or a note.${longNote}`);
      toast('Backup copied');
    } catch {
      setInfo(`Select the text above and copy it (${kb} KB).${longNote}`);
    }
  };

  const download = () => {
    const blob = new Blob([JSON.stringify(makeBackup(), null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = backupFileName();
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const restore = () => {
    try {
      toast(restoreBackup(restoreText), 4000);
      setRestoreText('');
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const erase = async () => {
    const extra = cloudEnabled ? ' This also removes the copy synced to your Telegram account.' : '';
    if (!(await askConfirm(`Erase all sellers, choices, groups and notes on this device? This can't be undone.${extra}`))) return;
    resetState();
    clearPhotos();
    clearUndo();
    void cloudEraseAll();
    go('load');
    toast('Erased');
  };

  return (
    <div className="view">
      <List className="list-flush">
        <Section header="Backup">
          <div className="pad">
            <p>Your sellers, choices, groups and notes are kept only in this browser. Copy a backup now and then into a note to yourself, or to move to another device.</p>
            {cloudEnabled && (
              <p className="callout">You're inside Telegram, so your choices, notes and seller list also sync through your Telegram account to your other devices (see Phone sync on the Load tab). Photos don't sync.</p>
            )}
            <div className="row">
              <Button onClick={copy}>Copy backup</Button>
              {!IN_TG && <Button mode="bezeled" onClick={download}>Save as file</Button>}
            </div>
            {out && <Textarea readOnly value={out} rows={4} onFocus={e => e.target.select()} />}
            {info && <p className="hint">{info}</p>}
          </div>
        </Section>

        <Section header="Restore" footer="Paste a backup here. It's merged with what's on this device, and the newest choice and note win.">
          <div className="pad">
            <Textarea placeholder="Paste backup text" rows={4} value={restoreText} onChange={e => setRestoreText(e.target.value)} />
            <div className="row"><Button mode="bezeled" disabled={!restoreText.trim()} onClick={restore}>Restore</Button></div>
          </div>
        </Section>

        <Section header="Start over">
          <div className="pad">
            <Button mode="plain" className="danger" onClick={erase}>Erase everything on this device</Button>
          </div>
        </Section>
      </List>
    </div>
  );
}
