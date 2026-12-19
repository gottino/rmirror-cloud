'use client';

import { useState } from 'react';
import { Button, Modal } from '@/components/ui';

export function ModalDemo() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open modal</Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title='Delete "Website Redesign"?'
        actions={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => setOpen(false)}>
              Delete notebook
            </Button>
          </>
        }
      >
        This removes the notebook, its 3 pages and their transcripts from rMirror. Pages already synced to Notion
        stay there. This cannot be undone.
      </Modal>
    </>
  );
}
