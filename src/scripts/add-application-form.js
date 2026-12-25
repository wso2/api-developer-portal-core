/*
 * Copyright (c) 2024-2026, Choreo Labs LLC. (https://choreolabs.com).
 *
 * Choreo Labs licenses this file to you under the Apache License,
 * Version 2.0 (the "License"); you may not use this file except
 * in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

//DOM References
const createModal = document.getElementById('app-create-modal');
const createModalClose = document.getElementById('app-create-close');
const remainingCharactersSpan = document.getElementById('remainingCharacters');
const nameError = document.getElementById('nameError');
const descriptionError = document.getElementById('descriptionError');
const saveButton = document.getElementById('createAppButton');
const cancelButton = document.getElementById('cancelCreateButton');
const applicationForm = document.getElementById('applicationForm');
const nameInput = document.getElementById('applicationName');
/* Dropped: `const name = document.getElementById('applicationName').value;`. It read the
   field at parse time, so it was always the empty string, and nothing used it - the submit
   handler reads the value again when it fires. It was also the one unguarded dereference
   left at module scope, which would have taken the whole script down on any page that
   loads it without a create form. */

let hasStartTyping = false;

/* The form is a dialog now, not a card expanded in the grid.

   The old showApplicationForm / toggleCreateCard / hideApplicationForm are gone. They
   existed only as onclick targets in applications-listing.hbs, which now binds through
   addEventListener instead. Dropping showApplicationForm also removes a real hazard: this
   file and subscription.js both declared a top-level function of that name, and both are
   loaded together on the apis, api-landing and mcp pages, where whichever parsed last
   silently won. subscription.js's is the one those pages mean. */

function openCreateModal() {
    if (!createModal) return;
    // Always open on a clean form: the dialog persists in the DOM between opens.
    if (applicationForm) applicationForm.reset();
    hasStartTyping = false;
    if (nameError) nameError.classList.add('d-none');
    if (descriptionError) descriptionError.style.display = 'none';
    if (remainingCharactersSpan) remainingCharactersSpan.textContent = '256';
    if (saveButton) saveButton.disabled = true;
    createModal.classList.add('show');
    document.body.classList.add('app-modal-open');
    // After the class lands, or focus() runs against a display:none subtree.
    setTimeout(() => nameInput?.focus(), 60);
}

function closeCreateModal() {
    if (!createModal) return;
    createModal.classList.remove('show');
    document.body.classList.remove('app-modal-open');
}


// Function to show loading state on Create button
window.showCreateButtonLoading = function (button) {
    if (button) {
        // Store original text
        button.dataset.originalText = button.innerHTML;
        button.innerHTML = 'Creating...';
        button.disabled = true;
        cancelButton.disabled = true;
        nameInput.disabled = true;
    }
};

// Function to restore Create button state
window.resetButtonState = function (button) {
    if (button && button.dataset.originalText) {
        button.innerHTML = button.dataset.originalText;
        button.disabled = false;
        cancelButton.disabled = false;
        nameInput.disabled = false;
    }
};

// Validation of the form
document.addEventListener('DOMContentLoaded', () => {
    const applicationNameInput = document.getElementById('applicationName');
    const descriptionTextarea = document.getElementById('applicationDescription');
    const MAX_CHARACTERS = 256;

    applicationNameInput.addEventListener('input', () => {
        hasStartTyping = true;
        validateForm();
    });

    const validateForm = () => {
        let hasError = false;

        if (!applicationNameInput.value.trim()) {
            if (hasStartTyping) {
                nameError.classList.remove('d-none');
            }
            hasError = true;
        } else {
            nameError.classList.add('d-none');
        }

        const remaining = descriptionTextarea
            ? MAX_CHARACTERS - descriptionTextarea.value.length
            : MAX_CHARACTERS;
        if (descriptionTextarea && remaining < 0) {
            descriptionError.style.display = 'block';
            hasError = true;
        } else {
            descriptionError.style.display = 'none';
        }

        if (saveButton) {
            saveButton.disabled = hasError;
        }
    };

    descriptionTextarea.addEventListener('input', () => {
        const remaining = Math.max(
            0,
            MAX_CHARACTERS - descriptionTextarea.value.length
        );
        remainingCharactersSpan.textContent = remaining;
        validateForm();
    });

    /* Was `closeModal('createAppModal')`, which threw: closeModal is defined in
       subscription.js, and the applications page does not load it. It also pointed at the
       shared create-app partial's dialog rather than this page's own form.
       No longer gated on the header create button existing either - that button is absent
       on an empty portal, where the dialog opens from the empty state, and the gate left
       Cancel dead there. */
    cancelButton?.addEventListener('click', closeCreateModal);
    createModalClose?.addEventListener('click', closeCreateModal);

    /* Delegated rather than bound to the two elements: both live inside
       #applicationsContainer, which refreshApplicationsList replaces wholesale after a
       create. Bound listeners would go with the old nodes and the button would die after
       the first application - the empty-state one especially, since creating from it is
       exactly what swaps it away. */
    document.addEventListener('click', (event) => {
        if (event.target.closest('#createButton, #createButtonEmpty')) openCreateModal();
    });

    // Click the backdrop, not the dialog, to dismiss.
    createModal?.addEventListener('click', (event) => {
        if (event.target === createModal) closeCreateModal();
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && createModal?.classList.contains('show')) {
            closeCreateModal();
        }
    });

    document
        .getElementById('applicationForm')
        .addEventListener('submit', (event) => {
            if (saveButton.disabled) {
                event.preventDefault();
            }
        });

    /* Shown after the reload that follows a successful create. alert.js is loaded by the
       alert partial, which this page renders, and both scripts are deferred - so showAlert
       is defined by the time this runs. Guarded anyway: the partial is not on every page
       that loads this script. */
    const createdParam = new URLSearchParams(window.location.search).get('created');
    if (createdParam === 'success') {
        if (typeof showAlert === 'function') {
            showAlert('Application created successfully!', 'success');
        }
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('created');
        window.history.replaceState({}, document.title, cleanUrl.toString());
    }

    // Initialize the character count and form validation on page load
    const remaining = Math.max(
        0,
        MAX_CHARACTERS - descriptionTextarea.value.length
    );
    remainingCharactersSpan.textContent = remaining;
    validateForm();
});

/* Re-renders the applications list in place of a page load.

   The page is fetched again and only #applicationsContainer is swapped in, so the markup
   is still the server's - the new card, its subscription count, the empty state giving way
   to the grid, the header's Create button appearing with the first application. Nothing
   here builds a card, so nothing can drift from what a reload would have shown.

   Everything inside the container is reached by inline onclick or by delegation, so the
   swap leaves nothing unbound. If the fetch fails, or the response is not this page any
   more - a session that has expired into a login redirect - it falls back to the reload
   this replaced rather than leaving a stale list on screen. */
async function refreshApplicationsList() {
    try {
        const response = await fetch(window.location.href, {
            credentials: 'same-origin',
            headers: { Accept: 'text/html' },
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);

        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const next = doc.getElementById('applicationsContainer');
        const current = document.getElementById('applicationsContainer');
        if (!next || !current) throw new Error('applications container not in the response');

        current.replaceWith(next);
        return true;
    } catch (error) {
        console.error('Could not refresh the applications list:', error);
        window.location.reload();
        return false;
    }
}

// Submittion of the form
applicationForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('applicationName').value;
    const description = document.getElementById(
        'applicationDescription'
    ).value;

    showCreateButtonLoading(saveButton);

    try {
        const response = await fetch('/devportal/applications', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            credentials: 'include',
            body: JSON.stringify({
                name,
                description,
                type: 'WEB',
            }),
        });

        if (!response.ok) {
            throw new Error(`HTTP error! Status: ${response.status}`);
        }

        await response.json();

        /* The dialog says nothing on success; the confirmation is the portal's own
           bottom-right alert, and the new card simply appears.

           The list still comes from the server - refreshApplicationsList re-fetches this
           page and swaps the container - so there is no client-built card to keep in step
           with what the server would have rendered. What is gone is the page load: the
           scroll position, and the white flash, stay put. */
        closeCreateModal();
        await refreshApplicationsList();
        if (typeof showAlert === 'function') {
            showAlert('Application created successfully!', 'success');
        }
    } catch (error) {
        resetButtonState(saveButton);
        console.error('Error saving application:', error);
        const messageOverlay = document.getElementById('message-overlay');
        if (messageOverlay && typeof window.showAppMessage === 'function') {
            window.showAppMessage(messageOverlay, 'Failed to create application.', 'error');
        }
    }
});

window.showAppMessage = function (overlay, message, type = 'success') {
    if (overlay) {
        // Clear any existing auto-hide timers
        if (overlay.hideTimer) {
            clearTimeout(overlay.hideTimer);
            overlay.hideTimer = null;
        }

        // Set message - keeping it simple and concise
        const messageText = overlay.querySelector('.message-text');
        if (messageText) messageText.textContent = message;

        // Set type (success/error)
        overlay.classList.remove('success', 'error');
        overlay.classList.add(type);

        // Update icon - ensure proper class structure for alignment
        const icon = overlay.querySelector('.message-icon');
        if (icon) {
            icon.className = 'bi message-icon ' + type;
            icon.classList.add(type === 'success' ? 'bi-check-circle-fill' : 'bi-exclamation-circle-fill');
        }

        // Show the overlay (remove hidden class if it exists)
        overlay.classList.remove('hidden');
        return overlay;
    }
    return null;
};
