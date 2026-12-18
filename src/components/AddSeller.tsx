import { Button, Input, Modal, Select } from '@telegram-apps/telegram-ui';
import { useState } from 'react';
import { addSeller } from '../lib/actions';
import { groupOfLink, parseInput } from '../lib/added';
import type { ChoiceValue, Seller, State } from '../lib/types';
import { useToast } from '../toast';

interface Props {
  state: State;
  open: boolean;
  /** An added seller to edit, or nothing to add a new one. */
  editing?: Seller;
  onClose: () => void;
  /** Open a seller's sheet (the one just added, or the one already in your list). */
  onOpenSeller?: (id: string) => void;
}

export function AddSellerModal({ state, open, editing, onClose, onOpenSeller }: Props) {
  return (
    <Modal className="seller-modal" open={open} onOpenChange={o => { if (!o) onClose(); }}
      header={<Modal.Header>{editing ? 'Edit seller' : 'Add seller'}</Modal.Header>}>
      {open && <Form key={editing?.id ?? 'new'} state={state} editing={editing} onClose={onClose} onOpenSeller={onOpenSeller} />}
    </Modal>
  );
}

function Form({ state, editing, onClose, onOpenSeller }: Omit<Props, 'open'>) {
  const toast = useToast();
  const [input, setInput] = useState(editing ? (editing.handle ? '@' + editing.handle : editing.cloudLink || '') : '');
  const [name, setName] = useState(editing && editing.name !== '@' + editing.handle ? editing.name : '');
  const [where, setWhere] = useState(editing?.where ?? '');
  const [put, setPut] = useState<'todo' | ChoiceValue>(editing ? state.choices[editing.id]?.v ?? 'todo' : 'todo');
  const [error, setError] = useState<{ text: string; existing?: string } | null>(null);

  const parsed = parseInput(input);
  const linkGroup = parsed ? groupOfLink(state, parsed) : undefined;
  const groupNames = [...new Set(Object.values(state.groups).map(g => g.name))].sort();

  const save = () => {
    const r = addSeller({ input, name, where, put, editing: editing?.id });
    if (!r.ok) { setError({ text: r.error, existing: r.existing }); return; }
    toast(editing ? 'Saved' : put === 'todo' ? 'Added: they’re first in Swipe' : 'Added');
    onClose();
  };

  return (
    <div className="modal-body add-body">
      {!editing && (
        <p className="hint">For sellers in groups you can’t export. Paste their @username, or a link to one of their messages:
          long-press the message → <b>Copy link</b> (only public groups and supergroups give links).</p>
      )}
      <Input header="Username or message link" placeholder="@seller or https://t.me/group/123" value={input}
        autoFocus={!editing} onChange={e => { setInput(e.target.value); setError(null); }} />
      {input.trim() && (
        <p className="hint add-parsed">
          {!parsed ? 'That isn’t a username or a Telegram message link.'
            : parsed.handle ? `Username @${parsed.handle}: their card gets an Open @${parsed.handle} button that goes to their profile.`
            : `A message link${linkGroup ? ` in ${linkGroup.name}` : ''}: their card gets an Open their message button. Tap their avatar there for the profile.`}
        </p>
      )}
      <Input header={parsed?.handle ? 'Name (optional)' : 'Name'} placeholder={parsed?.handle ? '@' + parsed.handle : 'e.g. Ada Phones'}
        value={name} maxLength={200} onChange={e => { setName(e.target.value); setError(null); }} />
      <Input header="Where you found them (optional)" placeholder={linkGroup?.name ?? 'Group name'} value={where}
        list="add-where" maxLength={120} onChange={e => setWhere(e.target.value)} />
      <datalist id="add-where">{groupNames.map(n => <option key={n} value={n} />)}</datalist>
      <Select header="Put them in" value={put} onChange={e => setPut(e.target.value as typeof put)}>
        <option value="todo">Swipe (decide later)</option>
        <option value="keep">Keep</option>
        <option value="maybe">Maybe</option>
      </Select>
      {error && (
        <p className="add-error">
          {error.text}{' '}
          {error.existing && onOpenSeller && (
            <button className="linkish" onClick={() => { onClose(); onOpenSeller(error.existing!); }}>Open them</button>
          )}
        </p>
      )}
      <Button mode="filled" stretched disabled={!parsed} onClick={save}>{editing ? 'Save' : 'Add seller'}</Button>
      {!editing && (
        <p className="hint">If a later export includes them (the same username, or the message you linked), they’re merged
          into that seller, keeping your choice, note and tags.</p>
      )}
    </div>
  );
}
