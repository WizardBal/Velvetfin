// Previous production placement function: negative control for the hidden-header regression.
window.testVelvetfin.Customize.ensureButton = function () {

            if (!this.available() || !userId()) return;

            const existing = document.querySelector('.mqx-hbtn');

            if (existing && existing.isConnected && existing.closest('.MuiAppBar-root, .skinHeader')) return;

            const userButton = document.querySelector('.MuiAppBar-root button[aria-controls="app-user-menu"]');

            if (userButton) {

                const userBox = userButton.parentElement;

                const buttonsBox = userBox.previousElementSibling;

                if (!buttonsBox) return;

                buttonsBox.append(existing || this.makeButton());

                return;

            }

            // Legacy layout header.

            const legacyUser = document.querySelector('.skinHeader .headerUserButton');

            if (legacyUser) {

                legacyUser.parentElement.insertBefore(existing || this.makeButton(), legacyUser);

            }

        };
