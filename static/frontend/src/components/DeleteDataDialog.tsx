import Button from '@atlaskit/button/new';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';

export function DeleteDataDialog({ open, busy, projectName, onCancel, onConfirm }: { open: boolean; busy: boolean; projectName: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <ModalTransition>
      {open && (
        <Modal onClose={onCancel}>
          <ModalHeader hasCloseButton>
            <ModalTitle appearance="danger">Delete Plaudit data</ModalTitle>
          </ModalHeader>
          <ModalBody>
            <p>This removes everything Plaudit has stored for {projectName}: imported cases, events, and observations. Jira issues are not affected. You can import again at any time.</p>
          </ModalBody>
          <ModalFooter>
            <Button appearance="subtle" onClick={onCancel}>Keep data</Button>
            <Button appearance="danger" isLoading={busy} onClick={onConfirm}>Delete data</Button>
          </ModalFooter>
        </Modal>
      )}
    </ModalTransition>
  );
}
