// Dashboard management modals & helpers (Bio page, Webhooks, Domains, Workspaces,
// smart-routing & A/B variant editors, and framed QR export/copy).

export function buildFramedQrCanvas(container, captionText) {
    const srcCanvas = container.querySelector('canvas');
    const img = container.querySelector('img');
    const size = 220;
    const pad = 16;
    const captionH = captionText ? 28 : 0;
    const out = document.createElement('canvas');
    out.width = size + pad * 2;
    out.height = size + pad * 2 + captionH;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    if (srcCanvas) ctx.drawImage(srcCanvas, pad, pad, size, size);
    else if (img) ctx.drawImage(img, pad, pad, size, size);
    if (captionText) {
        ctx.fillStyle = '#0f172a';
        ctx.font = '600 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(String(captionText).replace(/^https?:\/\//i, ''), out.width / 2, size + pad + 20, size);
    }
    return out;
}

export function createRuleRow(rule = {}) {
    const row = document.createElement('div');
    row.className = 'rule-row';
    const type = rule.type || 'device';
    row.innerHTML = `
        <select class="input rule-type" aria-label="Rule type">
            <option value="device"${type === 'device' ? ' selected' : ''}>Device</option>
            <option value="os"${type === 'os' ? ' selected' : ''}>OS</option>
            <option value="country"${type === 'country' ? ' selected' : ''}>Country</option>
        </select>
        <input class="input rule-match" type="text" placeholder="Mobile / iOS / US" value="${escapeAttr(rule.match || '')}">
        <input class="input rule-url" type="url" placeholder="https://..." value="${escapeAttr(rule.url || '')}">
        <button class="btn tiny btn-danger rule-remove" type="button" aria-label="Remove rule">&times;</button>
    `;
    return row;
}

export function createVariantRow(variant = {}) {
    const row = document.createElement('div');
    row.className = 'rule-row';
    row.innerHTML = `
        <input class="input var-label" type="text" placeholder="Label" value="${escapeAttr(variant.label || '')}">
        <input class="input var-weight" type="number" min="1" max="100" placeholder="Weight" value="${escapeAttr(variant.weight || 50)}">
        <input class="input var-url" type="url" placeholder="https://..." value="${escapeAttr(variant.url || '')}">
        <button class="btn tiny btn-danger var-remove" type="button" aria-label="Remove variant">&times;</button>
    `;
    return row;
}

export function collectRules(container) {
    const rules = [];
    container.querySelectorAll('.rule-row').forEach((row) => {
        const type = row.querySelector('.rule-type').value;
        const match = row.querySelector('.rule-match').value.trim();
        const url = row.querySelector('.rule-url').value.trim();
        if (match && url) rules.push({ type, match, url });
    });
    return rules;
}

export function collectVariants(container) {
    const variants = [];
    container.querySelectorAll('.rule-row').forEach((row) => {
        const label = row.querySelector('.var-label').value.trim();
        const weight = Number(row.querySelector('.var-weight').value) || 50;
        const url = row.querySelector('.var-url').value.trim();
        if (url) variants.push({ label, weight, url });
    });
    return variants;
}

function escapeAttr(val) {
    return String(val).replace(/[&<>"']/g, (c) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
}

export function initManagementModals({ auth, L, openModal, closeModal, onWorkspacesChanged }) {
    const esc = L.escapeHtml;
    const showToast = L.showToast;

    async function getToken() {
        return auth.currentUser.getIdToken(true);
    }

    // ---- Bio page modal ----
    const bioModal = document.getElementById('bioModal');
    const bioHandle = document.getElementById('bioHandle');
    const bioDisplayName = document.getElementById('bioDisplayName');
    const bioText = document.getElementById('bioText');
    const bioAvatar = document.getElementById('bioAvatar');
    const bioTheme = document.getElementById('bioTheme');
    const bioPinnedOnly = document.getElementById('bioPinnedOnly');
    const bioLinks = document.getElementById('bioLinks');
    const bioPublished = document.getElementById('bioPublished');
    const bioPreviewLink = document.getElementById('bioPreviewLink');
    const bioError = document.getElementById('bioError');
    const bioSave = document.getElementById('bioSave');

    async function openBio() {
        if (!auth.currentUser) return;
        L.closeSheet();
        bioError.hidden = true;
        openModal(bioModal);
        try {
            const res = await fetch('/api/profile', { headers: { Authorization: `Bearer ${await getToken()}` } });
            const data = await res.json().catch(() => ({}));
            const p = data.profile;
            if (p) {
                bioHandle.value = p.handle || '';
                bioDisplayName.value = p.displayName || '';
                bioText.value = p.bio || '';
                bioAvatar.value = p.avatarUrl || '';
                bioTheme.value = p.theme || 'auto';
                bioPinnedOnly.checked = !!p.showPinnedOnly;
                bioLinks.value = Array.isArray(p.links) ? p.links.join(', ') : '';
                bioPublished.checked = p.published !== false;
                bioPreviewLink.href = `/u/${encodeURIComponent(p.handle)}`;
                bioPreviewLink.hidden = !p.handle;
            } else {
                bioPreviewLink.hidden = true;
            }
        } catch {
            bioError.textContent = 'Could not load profile.';
            bioError.hidden = false;
        }
    }

    document.getElementById('sheetBio').addEventListener('click', openBio);
    document.getElementById('bioClose').addEventListener('click', () => closeModal(bioModal));
    bioModal.addEventListener('click', (e) => { if (e.target === bioModal) closeModal(bioModal); });
    bioSave.addEventListener('click', async () => {
        if (!auth.currentUser) return;
        bioSave.disabled = true;
        bioError.hidden = true;
        try {
            const res = await fetch('/api/profile', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({
                    handle: bioHandle.value.trim(),
                    displayName: bioDisplayName.value.trim(),
                    bio: bioText.value.trim(),
                    avatarUrl: bioAvatar.value.trim(),
                    theme: bioTheme.value,
                    showPinnedOnly: bioPinnedOnly.checked,
                    published: bioPublished.checked,
                    links: bioLinks.value.split(',').map((s) => s.trim()).filter(Boolean)
                })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not save bio page');
            bioPreviewLink.href = `/u/${encodeURIComponent(data.profile.handle)}`;
            bioPreviewLink.hidden = false;
            showToast('Bio page saved');
        } catch (err) {
            bioError.textContent = err.message;
            bioError.hidden = false;
        } finally {
            bioSave.disabled = false;
        }
    });

    // ---- Webhooks modal ----
    const whModal = document.getElementById('webhooksModal');
    const whList = document.getElementById('whList');
    const whUrl = document.getElementById('whUrl');
    const whLabel = document.getElementById('whLabel');
    const whSecretBox = document.getElementById('whSecretBox');
    const whSecretVal = document.getElementById('whSecretVal');
    const whError = document.getElementById('whError');
    const whCreate = document.getElementById('whCreate');

    async function loadWebhooks() {
        whList.innerHTML = '<div class="api-key-empty">Loading webhooks…</div>';
        try {
            const res = await fetch('/api/webhooks', { headers: { Authorization: `Bearer ${await getToken()}` } });
            const data = await res.json().catch(() => ({}));
            const list = data.webhooks || [];
            if (!list.length) {
                whList.innerHTML = '<div class="api-key-empty">No webhooks configured yet.</div>';
                return;
            }
            whList.innerHTML = '';
            list.forEach((h) => {
                const div = document.createElement('div');
                div.className = 'mgmt-item';
                const last = h.lastStatus ? `last status ${h.lastStatus}` : 'no deliveries yet';
                div.innerHTML = `
                    <div class="mgmt-item-main">
                        <div class="mgmt-item-title">${esc(h.label || h.url)}</div>
                        <div class="mgmt-item-meta">${esc(h.url)} · ${(h.events || []).join(', ')} · ${last}</div>
                    </div>
                    <div class="mgmt-item-actions">
                        <button class="btn tiny wh-test" data-id="${esc(h.id)}" type="button">Test</button>
                        <button class="btn tiny wh-toggle" data-id="${esc(h.id)}" data-active="${h.active ? '1' : '0'}" type="button">${h.active ? 'Pause' : 'Enable'}</button>
                        <button class="btn tiny btn-danger wh-del" data-id="${esc(h.id)}" type="button">Delete</button>
                    </div>`;
                whList.appendChild(div);
            });
        } catch {
            whList.innerHTML = '<div class="api-key-empty">Could not load webhooks.</div>';
        }
    }

    document.getElementById('sheetWebhooks').addEventListener('click', () => {
        if (!auth.currentUser) return;
        L.closeSheet();
        whSecretBox.hidden = true;
        whError.hidden = true;
        openModal(whModal);
        loadWebhooks();
    });
    document.getElementById('whClose').addEventListener('click', () => closeModal(whModal));
    whModal.addEventListener('click', (e) => { if (e.target === whModal) closeModal(whModal); });
    document.getElementById('whSecretCopy').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(whSecretVal.textContent); showToast('Secret copied'); } catch {}
    });
    whCreate.addEventListener('click', async () => {
        whError.hidden = true;
        whCreate.disabled = true;
        try {
            const events = Array.from(whModal.querySelectorAll('.wh-event:checked')).map((el) => el.value);
            const res = await fetch('/api/webhooks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({ url: whUrl.value.trim(), label: whLabel.value.trim(), events })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not create webhook');
            whSecretVal.textContent = data.secret;
            whSecretBox.hidden = false;
            whUrl.value = '';
            whLabel.value = '';
            showToast('Webhook created');
            await loadWebhooks();
        } catch (err) {
            whError.textContent = err.message;
            whError.hidden = false;
        } finally {
            whCreate.disabled = false;
        }
    });
    whList.addEventListener('click', async (e) => {
        const testBtn = e.target.closest('.wh-test');
        const toggleBtn = e.target.closest('.wh-toggle');
        const delBtn = e.target.closest('.wh-del');
        if (testBtn) {
            testBtn.disabled = true;
            try {
                const res = await fetch('/api/webhooks', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                    body: JSON.stringify({ action: 'test', id: testBtn.dataset.id })
                });
                const data = await res.json().catch(() => ({}));
                showToast(data.success ? `Ping delivered (${data.status})` : `Ping failed (${data.status || data.error})`);
                await loadWebhooks();
            } finally { testBtn.disabled = false; }
        } else if (toggleBtn) {
            const active = toggleBtn.dataset.active !== '1';
            await fetch(`/api/webhooks?id=${encodeURIComponent(toggleBtn.dataset.id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({ active })
            });
            await loadWebhooks();
        } else if (delBtn) {
            await fetch(`/api/webhooks?id=${encodeURIComponent(delBtn.dataset.id)}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${await getToken()}` }
            });
            showToast('Webhook deleted');
            await loadWebhooks();
        }
    });

    // ---- Domains modal ----
    const domModal = document.getElementById('domainsModal');
    const domList = document.getElementById('domList');
    const domInput = document.getElementById('domInput');
    const domError = document.getElementById('domError');
    const domAdd = document.getElementById('domAdd');

    async function loadDomains() {
        domList.innerHTML = '<div class="api-key-empty">Loading domains…</div>';
        try {
            const res = await fetch('/api/domains', { headers: { Authorization: `Bearer ${await getToken()}` } });
            const data = await res.json().catch(() => ({}));
            const list = data.domains || [];
            if (!list.length) {
                domList.innerHTML = '<div class="api-key-empty">No custom domains yet.</div>';
                return;
            }
            domList.innerHTML = '';
            list.forEach((d) => {
                const div = document.createElement('div');
                div.className = 'mgmt-item';
                const status = d.verified ? 'Verified' : `Add TXT: ${d.txtHost} = ${d.txtValue}`;
                div.innerHTML = `
                    <div class="mgmt-item-main">
                        <div class="mgmt-item-title">${esc(d.hostname)}</div>
                        <div class="mgmt-item-meta">${esc(status)}</div>
                    </div>
                    <div class="mgmt-item-actions">
                        ${d.verified ? '' : `<button class="btn tiny btn-primary dom-verify" data-id="${esc(d.id)}" type="button">Verify</button>`}
                        <button class="btn tiny btn-danger dom-del" data-id="${esc(d.id)}" type="button">Remove</button>
                    </div>`;
                domList.appendChild(div);
            });
        } catch {
            domList.innerHTML = '<div class="api-key-empty">Could not load domains.</div>';
        }
    }

    document.getElementById('sheetDomains').addEventListener('click', () => {
        if (!auth.currentUser) return;
        L.closeSheet();
        domError.hidden = true;
        openModal(domModal);
        loadDomains();
    });
    document.getElementById('domClose').addEventListener('click', () => closeModal(domModal));
    domModal.addEventListener('click', (e) => { if (e.target === domModal) closeModal(domModal); });
    domAdd.addEventListener('click', async () => {
        domError.hidden = true;
        domAdd.disabled = true;
        try {
            const res = await fetch('/api/domains', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({ hostname: domInput.value.trim() })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not add domain');
            domInput.value = '';
            showToast('Domain added — configure DNS TXT');
            await loadDomains();
        } catch (err) {
            domError.textContent = err.message;
            domError.hidden = false;
        } finally {
            domAdd.disabled = false;
        }
    });
    domList.addEventListener('click', async (e) => {
        const verifyBtn = e.target.closest('.dom-verify');
        const delBtn = e.target.closest('.dom-del');
        if (verifyBtn) {
            domError.hidden = true;
            verifyBtn.disabled = true;
            try {
                const res = await fetch('/api/domains', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                    body: JSON.stringify({ action: 'verify', id: verifyBtn.dataset.id })
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(data.error || 'Verification failed');
                showToast('Domain verified');
                await loadDomains();
            } catch (err) {
                domError.textContent = err.message;
                domError.hidden = false;
            } finally { verifyBtn.disabled = false; }
        } else if (delBtn) {
            await fetch(`/api/domains?id=${encodeURIComponent(delBtn.dataset.id)}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${await getToken()}` }
            });
            showToast('Domain removed');
            await loadDomains();
        }
    });

    // ---- Workspaces modal ----
    const wsModal = document.getElementById('workspacesModal');
    const wsList = document.getElementById('wsList');
    const wsName = document.getElementById('wsName');
    const wsJoinToken = document.getElementById('wsJoinToken');
    const wsError = document.getElementById('wsError');

    async function loadWorkspaces() {
        if (!auth.currentUser) return [];
        try {
            const res = await fetch('/api/workspaces', { headers: { Authorization: `Bearer ${await getToken()}` } });
            const data = await res.json().catch(() => ({}));
            const list = data.workspaces || [];
            if (onWorkspacesChanged) onWorkspacesChanged(list);
            wsList.innerHTML = '';
            if (!list.length) {
                wsList.innerHTML = '<div class="api-key-empty">No shared workspaces yet. Create one or join with an invite token.</div>';
                return list;
            }
            list.forEach((w) => {
                const div = document.createElement('div');
                div.className = 'mgmt-item';
                const inviteText = w.inviteToken ? ` · invite: ${w.inviteToken} (${w.inviteRole})` : '';
                div.innerHTML = `
                    <div class="mgmt-item-main">
                        <div class="mgmt-item-title">${esc(w.name)}</div>
                        <div class="mgmt-item-meta">${esc(w.role)} · ${w.memberCount} member(s)${esc(inviteText)}</div>
                    </div>
                    <div class="mgmt-item-actions">
                        ${w.inviteToken ? `<button class="btn tiny ws-copy" data-token="${esc(w.inviteToken)}" type="button">Copy invite</button>` : ''}
                        ${w.role === 'owner' ? `<button class="btn tiny btn-danger ws-del" data-id="${esc(w.id)}" type="button">Delete</button>` : ''}
                    </div>`;
                wsList.appendChild(div);
            });
            return list;
        } catch {
            wsList.innerHTML = '<div class="api-key-empty">Could not load workspaces.</div>';
            return [];
        }
    }

    document.getElementById('sheetWorkspaces').addEventListener('click', () => {
        if (!auth.currentUser) return;
        L.closeSheet();
        wsError.hidden = true;
        openModal(wsModal);
        loadWorkspaces();
    });
    document.getElementById('wsClose').addEventListener('click', () => closeModal(wsModal));
    wsModal.addEventListener('click', (e) => { if (e.target === wsModal) closeModal(wsModal); });
    document.getElementById('wsCreate').addEventListener('click', async () => {
        wsError.hidden = true;
        try {
            const res = await fetch('/api/workspaces', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({ name: wsName.value.trim() })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not create workspace');
            wsName.value = '';
            showToast('Workspace created');
            await loadWorkspaces();
        } catch (err) {
            wsError.textContent = err.message;
            wsError.hidden = false;
        }
    });
    document.getElementById('wsJoin').addEventListener('click', async () => {
        wsError.hidden = true;
        try {
            const res = await fetch('/api/workspaces', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
                body: JSON.stringify({ action: 'join', inviteToken: wsJoinToken.value.trim() })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Could not join workspace');
            wsJoinToken.value = '';
            showToast('Joined workspace');
            await loadWorkspaces();
        } catch (err) {
            wsError.textContent = err.message;
            wsError.hidden = false;
        }
    });
    wsList.addEventListener('click', async (e) => {
        const copyBtn = e.target.closest('.ws-copy');
        const delBtn = e.target.closest('.ws-del');
        if (copyBtn) {
            try { await navigator.clipboard.writeText(copyBtn.dataset.token); showToast('Invite token copied'); } catch {}
        } else if (delBtn) {
            await fetch(`/api/workspaces?id=${encodeURIComponent(delBtn.dataset.id)}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${await getToken()}` }
            });
            showToast('Workspace deleted');
            await loadWorkspaces();
        }
    });

    return { loadWorkspaces };
}
