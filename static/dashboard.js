let currentUser = null;
let subjects = [];
let activeSubjectId = null;
let pendingConfirmAction = null;

const ICONS = {
    edit: `<svg viewBox="0 0 24 24"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`,
    trash: `<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`,
    video: `<svg viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>`,
    drive: `<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>`,
    code: `<svg viewBox="0 0 24 24"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>`,
    web: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`,
    moon: `<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`,
    sun: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`,
};

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function detectSource(url, materialType) {
    const u = (url || '').toLowerCase();
    if (u.includes('youtube.com') || u.includes('youtu.be') || u.includes('vimeo.com') || materialType === 'video') {
        return { label: 'Video', icon: ICONS.video, isVideo: true };
    }
    if (u.includes('drive.google.com') || u.includes('docs.google.com')) {
        return { label: 'Drive', icon: ICONS.drive, isVideo: false };
    }
    if (u.includes('github.com') || materialType === 'code') {
        return { label: 'GitHub', icon: ICONS.code, isVideo: false };
    }
    if (u.endsWith('.pdf') || materialType === 'pdf') {
        return { label: 'PDF', icon: ICONS.drive, isVideo: false };
    }
    return { label: 'Web', icon: ICONS.web, isVideo: false };
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3500);
}

async function apiJson(url, options = {}) {
    const res = await fetch(url, {
        headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
        ...options,
    });
    if (res.status === 401) {
        window.location.href = '/';
        throw new Error('Unauthorized');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.message || data.error || 'Request failed');
    }
    return data;
}

function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('open');
}

function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
}

// Custom Liquid Glass Confirmation Pop-up
function openConfirmModal(title, message, onConfirm, confirmLabel = 'Delete') {
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-message').textContent = message;
    const proceedBtn = document.getElementById('confirm-proceed-btn');
    proceedBtn.textContent = confirmLabel;
    pendingConfirmAction = onConfirm;
    openModal('confirm-modal');
}

function closeConfirmModal() {
    closeModal('confirm-modal');
    pendingConfirmAction = null;
}

document.getElementById('confirm-proceed-btn').addEventListener('click', async () => {
    const action = pendingConfirmAction;
    closeConfirmModal();
    if (action) await action();
});

function toggleSidebarCollapse() {
    const sb = document.getElementById('sidebar');
    if (window.innerWidth <= 900) {
        sb.classList.toggle('mobile-open');
    } else {
        sb.classList.toggle('collapsed');
    }
}

function toggleSidebarMenu() {
    toggleSidebarCollapse();
}

function switchView(viewName) {
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach(n => {
        n.classList.toggle('active', n.dataset.view === viewName);
    });
    document.getElementById('sidebar').classList.remove('mobile-open');

    const fab = document.getElementById('add-subject-fab');
    if (fab) {
        fab.style.display = (viewName === 'dashboard' || viewName === 'subjects') ? 'flex' : 'none';
    }

    if (viewName === 'notes') loadNotes();
    if (viewName === 'library') loadLibrary();
    if (viewName === 'profile') loadProfile();
    if (viewName === 'support') loadMySupport();
    if (viewName === 'admin') switchAdminTab('overview');
}

function switchSettingsTab(tabName, btn) {
    document.querySelectorAll('.settings-tab-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    document.querySelectorAll('.settings-pane').forEach(p => p.classList.remove('active'));
    const pane = document.getElementById(`settings-pane-${tabName}`);
    if (pane) pane.classList.add('active');
}

function applyPreferences(prefs) {
    const appearance = (prefs && prefs.appearance) || {};
    const theme = appearance.theme || localStorage.getItem('mustudy_theme') || 'light';
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('mustudy_theme', theme);

    const topBtn = document.getElementById('theme-toggle-top');
    if (topBtn) {
        topBtn.innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
        topBtn.title = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    }

    document.body.classList.toggle('reduce-motion', Boolean(appearance.reduce_motion));
    document.body.classList.toggle('compact-density', Boolean(appearance.compact_density));

    const setTheme = document.getElementById('set-theme');
    if (setTheme) setTheme.value = theme;
    const setMotion = document.getElementById('set-reduce-motion');
    if (setMotion) setMotion.value = String(Boolean(appearance.reduce_motion));
    const setCompact = document.getElementById('set-compact');
    if (setCompact) setCompact.value = String(Boolean(appearance.compact_density));

    const notifs = (prefs && prefs.notifications) || {};
    const ns = document.getElementById('set-notif-security');
    if (ns) ns.checked = notifs.email_security_alerts !== false;
    const nsup = document.getElementById('set-notif-support');
    if (nsup) nsup.checked = notifs.email_support_updates !== false;

    const priv = (prefs && prefs.privacy) || {};
    const pr = document.getElementById('set-priv-recent');
    if (pr) pr.checked = priv.track_recent_materials !== false;
    const pa = document.getElementById('set-priv-academic');
    if (pa) pa.checked = priv.show_academic_profile !== false;
}

async function toggleWorkspaceTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    const setTheme = document.getElementById('set-theme');
    if (setTheme) setTheme.value = next;
    await savePreferences({ appearance: { theme: next } });
}

async function savePreferences(override = null) {
    const payload = override || {
        appearance: {
            theme: document.getElementById('set-theme').value,
            reduce_motion: document.getElementById('set-reduce-motion').value === 'true',
            compact_density: document.getElementById('set-compact').value === 'true',
        },
        notifications: {
            email_security_alerts: document.getElementById('set-notif-security').checked,
            email_support_updates: document.getElementById('set-notif-support').checked,
        },
        privacy: {
            track_recent_materials: document.getElementById('set-priv-recent').checked,
            show_academic_profile: document.getElementById('set-priv-academic').checked,
        },
    };
    try {
        const res = await apiJson('/api/settings/preferences', {
            method: 'PUT',
            body: JSON.stringify(payload),
        });
        if (currentUser) currentUser.preferences = res.preferences;
        applyPreferences(res.preferences);
        showToast('Settings saved.');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function handleLogout() {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/';
}

// --- INITIALIZATION & DATA ---

async function loadInitialData() {
    try {
        const me = await apiJson('/api/me');
        currentUser = me.user;
        applyPreferences(currentUser.preferences);
        await Promise.all([
            refreshSubjectsAndStats(),
            loadRecentMaterials(),
            loadNotes(),
        ]);
    } catch (err) {
        console.error(err);
    }
}

async function refreshSubjectsAndStats() {
    subjects = await apiJson('/api/subjects');

    const statSub = document.getElementById('stat-subjects');
    const statMat = document.getElementById('stat-materials');
    const statVid = document.getElementById('stat-videos');
    if (statSub || statMat || statVid) {
        let matCount = 0;
        let videoCount = 0;
        subjects.forEach(s => {
            (s.materials || []).forEach(m => {
                matCount += 1;
                if (detectSource(m.url, m.material_type).isVideo) videoCount += 1;
            });
        });
        if (statSub) statSub.textContent = subjects.length;
        if (statMat) statMat.textContent = matCount;
        if (statVid) statVid.textContent = videoCount;
    }

    renderSubjectsGrid('dash-subjects-grid', subjects.slice(0, 6));
    renderSubjectsGrid('subjects-grid', subjects);

    if (activeSubjectId) {
        renderSubjectDetail();
    }
}

function renderSubjectsGrid(containerId, list) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!list.length) {
        container.innerHTML = `<div class="glass-card empty-state" style="grid-column:1/-1;"><h3>No subjects yet</h3><p>Click <strong>+ New Subject</strong> to create a folder for your links.</p></div>`;
        return;
    }
    container.innerHTML = list.map(s => `
        <div class="glass-card subject-card" onclick="openSubjectDetail(${s.id})">
            <div>
                <h3 style="font-size:17px;">${escapeHtml(s.title)}</h3>
                <p style="font-size:13px; color:var(--text-muted); margin-top:6px;">${s.materials.length} saved link${s.materials.length === 1 ? '' : 's'}</p>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; padding-top:10px; border-top:1px solid var(--glass-line);" onclick="event.stopPropagation()">
                <span style="font-size:12px; font-weight:600; color:var(--text-secondary); cursor:pointer;" onclick="openSubjectDetail(${s.id})">Open Folder &rarr;</span>
                <div class="row-actions">
                    <button class="icon-btn" title="Edit Subject" aria-label="Edit Subject" onclick="openSubjectModal(true, ${s.id})">${ICONS.edit}</button>
                    <button class="icon-btn danger" title="Delete Subject" aria-label="Delete Subject" onclick="requestDeleteSubject(${s.id}, '${escapeHtml(s.title)}')">${ICONS.trash}</button>
                </div>
            </div>
        </div>
    `).join('');
}

function trackMaterialAccess(materialId) {
    apiJson(`/api/materials/${materialId}/access`, { method: 'POST' }).then(loadRecentMaterials).catch(() => {});
}

async function loadRecentMaterials() {
    const container = document.getElementById('recent-materials-list');
    if (!container) return;
    try {
        const items = await apiJson('/api/recent');
        if (!items.length) {
            container.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">No recently opened links yet.</p>`;
            return;
        }
        container.innerHTML = items.map(m => {
            const src = detectSource(m.url, m.material_type);
            return `
                <div class="material-row">
                    <div class="material-link-wrap">
                        <span class="source-badge">${src.icon} ${src.label}</span>
                        <a class="material-direct-link" href="${escapeHtml(m.url || '#')}" target="_blank" rel="noopener noreferrer" onclick="trackMaterialAccess(${m.id})">${escapeHtml(m.title)}</a>
                    </div>
                </div>
            `;
        }).join('');
    } catch {
        container.innerHTML = '';
    }
}

// --- INSIDE SUBJECT FOLDER (DIRECT TOUCHABLE LINKS + ICON ACTIONS) ---

function openSubjectDetail(subjectId) {
    activeSubjectId = subjectId;
    switchView('subject-detail');
    renderSubjectDetail();
}

function renderSubjectDetail() {
    const subject = subjects.find(s => s.id === activeSubjectId);
    if (!subject) return;

    document.getElementById('detail-subject-title').textContent = subject.title;
    const categories = ['Notes-Books', 'Tutorials-Links', 'Assignments-Projects', 'Others'];
    const totalMats = (subject.materials || []).length;
    const emptyEl = document.getElementById('subject-empty-state');
    if (emptyEl) emptyEl.style.display = totalMats === 0 ? 'block' : 'none';

    categories.forEach(cat => {
        const boxEl = document.getElementById(`cat-box-${cat}`);
        const listEl = document.getElementById(`list-${cat}`);
        if (!listEl || !boxEl) return;
        const mats = (subject.materials || []).filter(m => m.category === cat);

        if (!mats.length) {
            boxEl.style.display = 'none';
            listEl.innerHTML = '';
            return;
        }

        boxEl.style.display = 'block';

        listEl.innerHTML = mats.map(m => {
            const src = detectSource(m.url, m.material_type);
            return `
                <div class="material-row">
                    <div class="material-link-wrap">
                        <span class="source-badge" title="${src.label}">${src.icon} ${src.label}</span>
                        <a class="material-direct-link" href="${escapeHtml(m.url || '#')}" target="_blank" rel="noopener noreferrer" title="Open ${escapeHtml(m.title)}" onclick="trackMaterialAccess(${m.id})">${escapeHtml(m.title)}</a>
                    </div>
                    <div class="row-actions">
                        <button class="icon-btn" title="Edit" aria-label="Edit Material" onclick="openMaterialModal(true, ${m.id})">${ICONS.edit}</button>
                        <button class="icon-btn danger" title="Delete" aria-label="Delete Material" onclick="requestDeleteMaterial(${m.id}, '${escapeHtml(m.title)}')">${ICONS.trash}</button>
                    </div>
                </div>
            `;
        }).join('');
    });
    renderSubjectNotes(subject.id);
}

// --- SUBJECT & MATERIAL MODALS ---

function openSubjectModal(isEdit = false, subjectId = null) {
    document.getElementById('subject-form').reset();
    document.getElementById('edit-subject-id').value = '';
    if (isEdit && subjectId) {
        const s = subjects.find(x => x.id === subjectId);
        if (!s) return;
        document.getElementById('subject-modal-title').textContent = 'Edit Subject';
        document.getElementById('edit-subject-id').value = s.id;
        document.getElementById('sub-title').value = s.title;
    } else {
        document.getElementById('subject-modal-title').textContent = 'New Subject';
    }
    openModal('subject-modal');
}

document.getElementById('subject-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-subject-id').value;
    const payload = { title: document.getElementById('sub-title').value };
    try {
        if (id) {
            await apiJson(`/api/subjects/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
            showToast('Subject updated.');
        } else {
            await apiJson('/api/subjects', { method: 'POST', body: JSON.stringify(payload) });
            showToast('Subject created.');
        }
        closeModal('subject-modal');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

function requestDeleteSubject(id, title) {
    openConfirmModal(
        'Delete Subject',
        `Are you sure you want to delete "${title}" and all its saved links?`,
        async () => {
            try {
                await apiJson(`/api/subjects/${id}`, { method: 'DELETE' });
                if (activeSubjectId === id) switchView('subjects');
                showToast('Subject deleted.');
                await refreshSubjectsAndStats();
            } catch (err) {
                showToast(err.message, 'error');
            }
        }
    );
}

function openMaterialModal(isEdit = false, matId = null) {
    document.getElementById('material-form').reset();
    document.getElementById('edit-material-id').value = '';
    if (isEdit && matId) {
        const s = subjects.find(x => x.id === activeSubjectId);
        const m = s && s.materials.find(x => x.id === matId);
        if (!m) return;
        document.getElementById('material-modal-title').textContent = 'Edit Material Link';
        document.getElementById('edit-material-id').value = m.id;
        document.getElementById('mat-title').value = m.title;
        document.getElementById('mat-url').value = m.url || '';
        document.getElementById('mat-category').value = m.category;
    } else {
        document.getElementById('material-modal-title').textContent = 'Add Material Link';
    }
    openModal('material-modal');
}

document.getElementById('material-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-material-id').value;
    const url = document.getElementById('mat-url').value.trim();
    const detected = detectSource(url, '');
    const payload = {
        subject_id: activeSubjectId,
        title: document.getElementById('mat-title').value,
        url,
        category: document.getElementById('mat-category').value,
        material_type: detected.isVideo ? 'video' : 'link',
    };
    try {
        if (id) {
            await apiJson(`/api/materials/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
            showToast('Material updated.');
        } else {
            await apiJson('/api/materials', { method: 'POST', body: JSON.stringify(payload) });
            showToast('Material added.');
        }
        closeModal('material-modal');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

function requestDeleteMaterial(id, title) {
    openConfirmModal(
        'Delete Material',
        `Are you sure you want to remove "${title}"?`,
        async () => {
            try {
                await apiJson(`/api/materials/${id}`, { method: 'DELETE' });
                showToast('Material deleted.');
                await refreshSubjectsAndStats();
                await loadRecentMaterials();
            } catch (err) {
                showToast(err.message, 'error');
            }
        }
    );
}

// --- SEARCH MATERIALS ---

function runGlobalSearch() {
    document.getElementById('lib-search').value = document.getElementById('global-search-input').value;
    switchView('library');
}

async function loadLibrary() {
    const q = encodeURIComponent(document.getElementById('lib-search').value || '');
    const cat = encodeURIComponent(document.getElementById('lib-category').value || '');
    const data = await apiJson(`/api/library?q=${q}&category=${cat}`);
    const container = document.getElementById('library-results');

    if (!data.materials.length) {
        container.innerHTML = `<div class="glass-card empty-state"><h3>No matching materials</h3><p>Try another keyword or clear filters.</p></div>`;
        return;
    }

    container.innerHTML = data.materials.map(m => {
        const src = detectSource(m.url, m.material_type);
        return `
            <div class="glass-card material-row" style="padding:14px 18px;">
                <div class="material-link-wrap">
                    <span class="source-badge">${src.icon} ${src.label}</span>
                    <a class="material-direct-link" href="${escapeHtml(m.url || '#')}" target="_blank" rel="noopener noreferrer" onclick="trackMaterialAccess(${m.id})">${escapeHtml(m.title)}</a>
                    <span style="font-size:12px; color:var(--text-muted);">&mdash; ${escapeHtml(m.subject_title)}</span>
                </div>
            </div>
        `;
    }).join('');
}

// --- PROFILE & ACCOUNT SECURITY ---

async function loadProfile() {
    const res = await apiJson('/api/profile');
    const u = res.user;
    currentUser = u;
    document.getElementById('prof-first-name').value = u.first_name || '';
    document.getElementById('prof-middle-name').value = u.middle_name || '';
    document.getElementById('prof-last-name').value = u.last_name || '';
    document.getElementById('prof-country').value = u.country || '';
    document.getElementById('prof-bio').value = u.bio || '';

    document.getElementById('prof-university').value = u.university || '';
    document.getElementById('prof-faculty').value = u.faculty || '';
    document.getElementById('prof-programme').value = u.programme || '';
    document.getElementById('prof-year').value = u.year_of_study || '';
    document.getElementById('prof-interests').value = u.academic_interests || '';

    document.getElementById('prof-email').textContent = u.email;
    document.getElementById('prof-role').textContent = u.role;
    document.getElementById('prof-created-at').textContent = u.created_at ? new Date(u.created_at).toLocaleDateString() : '—';
    document.getElementById('prof-last-login').textContent = u.last_login_at ? new Date(u.last_login_at).toLocaleString() : 'Current session';
}

document.getElementById('profile-personal-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/profile/personal', {
            method: 'PUT',
            body: JSON.stringify({
                first_name: document.getElementById('prof-first-name').value,
                middle_name: document.getElementById('prof-middle-name').value,
                last_name: document.getElementById('prof-last-name').value,
                country: document.getElementById('prof-country').value,
                bio: document.getElementById('prof-bio').value,
            }),
        });
        document.getElementById('sidebar-fullname').textContent = res.user.fullname;
        document.getElementById('dash-first-name').textContent = res.user.first_name;
        showToast(res.message);
    } catch (err) {
        showToast(err.message, 'error');
    }
});

document.getElementById('profile-academic-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/profile/academic', {
            method: 'PUT',
            body: JSON.stringify({
                university: document.getElementById('prof-university').value,
                faculty: document.getElementById('prof-faculty').value,
                programme: document.getElementById('prof-programme').value,
                year_of_study: document.getElementById('prof-year').value,
                academic_interests: document.getElementById('prof-interests').value,
            }),
        });
        showToast(res.message);
    } catch (err) {
        showToast(err.message, 'error');
    }
});

document.getElementById('change-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/profile/change-password', {
            method: 'POST',
            body: JSON.stringify({
                current_password: document.getElementById('cp-current').value,
                new_password: document.getElementById('cp-new').value,
                confirm_password: document.getElementById('cp-confirm').value,
            }),
        });
        e.target.reset();
        showToast(res.message);
    } catch (err) {
        showToast(err.message, 'error');
    }
});

document.getElementById('request-email-change-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/profile/request-email-change', {
            method: 'POST',
            body: JSON.stringify({
                new_email: document.getElementById('ce-new-email').value,
                current_password: document.getElementById('ce-password').value,
            }),
        });
        document.getElementById('confirm-email-change-form').style.display = 'block';
        showToast(res.message);
    } catch (err) {
        showToast(err.message, 'error');
    }
});

document.getElementById('confirm-email-change-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/profile/confirm-email-change', {
            method: 'POST',
            body: JSON.stringify({ code: document.getElementById('ce-code').value }),
        });
        document.getElementById('confirm-email-change-form').style.display = 'none';
        document.getElementById('request-email-change-form').reset();
        showToast(res.message);
        loadProfile();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

function handleSelfDeleteAccount() {
    const password = document.getElementById('delete-acct-password').value;
    if (!password) {
        showToast('Enter your password to confirm deletion.', 'error');
        return;
    }
    openConfirmModal(
        'Delete Account',
        'Permanently delete your account and all your saved subjects and links? This cannot be undone.',
        async () => {
            try {
                await apiJson('/api/profile/delete-account', { method: 'POST', body: JSON.stringify({ password }) });
                window.location.href = '/';
            } catch (err) {
                showToast(err.message, 'error');
            }
        },
        'Delete Account'
    );
}

// --- SUPPORT ---

document.getElementById('user-support-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await apiJson('/api/support/requests', {
            method: 'POST',
            body: JSON.stringify({
                category: document.getElementById('usup-category').value,
                subject: document.getElementById('usup-subject').value,
                description: document.getElementById('usup-desc').value,
            }),
        });
        e.target.reset();
        showToast(res.message);
        loadMySupport();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

async function loadMySupport() {
    const list = await apiJson('/api/support/my-requests');
    const container = document.getElementById('my-support-list');
    if (!list.length) {
        container.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">No support requests submitted yet.</p>`;
        return;
    }
    container.innerHTML = list.map(t => `
        <div class="resource-card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <strong>#${t.id}: ${escapeHtml(t.subject)}</strong>
                <span class="badge">${escapeHtml(t.status)}</span>
            </div>
            <p style="font-size:13px; color:var(--text-secondary); margin-top:6px;">${escapeHtml(t.description)}</p>
            ${t.messages.slice(1).map(m => `<div style="margin-top:8px; padding:8px; border-radius:8px; background:var(--glass); font-size:12.5px;"><strong>${escapeHtml(m.sender_name)} (${m.sender_role}):</strong> ${escapeHtml(m.message)}</div>`).join('')}
        </div>
    `).join('');
}

// --- ADMIN CONSOLE ---

function switchAdminTab(tab) {
    document.querySelectorAll('.admin-tab').forEach(el => el.style.display = 'none');
    const target = document.getElementById(`admin-tab-${tab}`);
    if (target) target.style.display = 'block';
    if (tab === 'overview') loadAdminOverview();
    if (tab === 'users') loadAdminUsers();
    if (tab === 'support') loadAdminSupport();
    if (tab === 'audit') loadAdminAuditLogs();
}

async function loadAdminOverview() {
    const data = await apiJson('/api/admin/overview');
    const m = data.metrics;
    document.getElementById('admin-metrics-grid').innerHTML = `
        <div class="glass-card stat-card"><div class="stat-label">Total Users</div><div class="stat-value">${m.total_users}</div></div>
        <div class="glass-card stat-card"><div class="stat-label">Verified / Unverified</div><div class="stat-value">${m.verified_users} / ${m.unverified_users}</div></div>
        <div class="glass-card stat-card"><div class="stat-label">Suspended</div><div class="stat-value">${m.suspended_users}</div></div>
        <div class="glass-card stat-card"><div class="stat-label">Pending Support</div><div class="stat-value">${m.pending_support}</div></div>
    `;
    document.getElementById('admin-recent-users').innerHTML = data.recent_registrations.map(u => `
        <div style="padding:8px 0; border-bottom:1px solid var(--glass-line); display:flex; justify-content:space-between; font-size:13px;">
            <span><strong>${escapeHtml(u.fullname)}</strong> (${escapeHtml(u.email)})</span>
            <span class="badge">${u.is_verified ? 'Verified' : 'Unverified'}</span>
        </div>
    `).join('');
    document.getElementById('admin-recent-logs').innerHTML = data.recent_activity.map(l => `
        <div style="padding:8px 0; border-bottom:1px solid var(--glass-line); font-size:12.5px;">
            <strong>${escapeHtml(l.event_type)}</strong> &mdash; ${escapeHtml(l.details || '')}
        </div>
    `).join('');
}

async function loadAdminUsers() {
    const q = encodeURIComponent(document.getElementById('admin-user-search').value || '');
    const role = encodeURIComponent(document.getElementById('admin-user-role').value || '');
    const status = encodeURIComponent(document.getElementById('admin-user-status').value || '');
    const verified = encodeURIComponent(document.getElementById('admin-user-verified').value || '');
    const users = await apiJson(`/api/admin/users?q=${q}&role=${role}&status=${status}&verified=${verified}`);
    const myRole = document.body.dataset.userRole;

    document.getElementById('admin-users-tbody').innerHTML = users.map(u => `
        <tr>
            <td><strong>${escapeHtml(u.fullname)}</strong></td>
            <td>${escapeHtml(u.email)}</td>
            <td><span class="badge">${escapeHtml(u.role)}</span></td>
            <td><span class="badge ${u.status === 'active' ? '' : 'badge-red'}">${escapeHtml(u.status)}</span></td>
            <td>${u.is_verified ? 'Yes' : 'No'}</td>
            <td style="display:flex; gap:5px; flex-wrap:wrap;">
                <button class="btn btn-glass btn-sm" onclick="viewAdminUserDetail(${u.id})">View</button>
                ${!u.is_verified ? `<button class="btn btn-glass btn-sm" onclick="adminResendVerif(${u.id})">Resend OTP</button>` : ''}
                <button class="btn btn-glass btn-sm" onclick="adminInitiateReset(${u.id})">Send Reset</button>
                ${u.status === 'active'
                    ? `<button class="btn btn-danger btn-sm" onclick="adminSuspendUser(${u.id}, '${escapeHtml(u.email)}')">Suspend</button>`
                    : `<button class="btn btn-primary btn-sm" onclick="adminReactivateUser(${u.id})">Reactivate</button>`}
                ${myRole === 'SUPER_ADMIN' && u.role !== 'SUPER_ADMIN'
                    ? `<button class="btn btn-glass btn-sm" onclick="adminToggleRole(${u.id}, '${u.role === 'ADMIN' ? 'USER' : 'ADMIN'}')">${u.role === 'ADMIN' ? 'Demote' : 'Make Admin'}</button>`
                    : ''}
                <button class="icon-btn danger" title="Delete User" aria-label="Delete User" onclick="adminDeleteUser(${u.id}, '${escapeHtml(u.email)}')">${ICONS.trash}</button>
            </td>
        </tr>
    `).join('');
}

async function viewAdminUserDetail(userId) {
    const u = await apiJson(`/api/admin/users/${userId}`);
    document.getElementById('admin-user-detail-body').innerHTML = `
        <p><strong>Name:</strong> ${escapeHtml(u.fullname)} &bull; <strong>Email:</strong> ${escapeHtml(u.email)}</p>
        <p style="margin-top:6px;"><strong>Role:</strong> ${escapeHtml(u.role)} &bull; <strong>Status:</strong> ${escapeHtml(u.status)} &bull; <strong>Subjects:</strong> ${u.subjects_count}</p>
        <h4 style="margin:14px 0 8px;">Recent Account Activity</h4>
        ${(u.activity || []).map(a => `<div style="font-size:12.5px; padding:6px 0; border-bottom:1px solid var(--glass-line);"><strong>${escapeHtml(a.event_type)}</strong>: ${escapeHtml(a.details || '')}</div>`).join('') || '<p style="font-size:13px; color:var(--text-muted);">No recorded activity.</p>'}
    `;
    openModal('admin-user-modal');
}

async function adminResendVerif(id) {
    try { const r = await apiJson(`/api/admin/users/${id}/resend-verification`, { method: 'POST' }); showToast(r.message); }
    catch (e) { showToast(e.message, 'error'); }
}
async function adminInitiateReset(id) {
    try { const r = await apiJson(`/api/admin/users/${id}/initiate-reset`, { method: 'POST' }); showToast(r.message); }
    catch (e) { showToast(e.message, 'error'); }
}
function adminSuspendUser(id, email) {
    openConfirmModal(
        'Suspend Account',
        `Suspend ${email}? They will not be able to sign in until reactivated.`,
        async () => {
            try {
                const r = await apiJson(`/api/admin/users/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: 'Administrative action' }) });
                showToast(r.message);
                loadAdminUsers();
            } catch (e) { showToast(e.message, 'error'); }
        },
        'Suspend'
    );
}
async function adminReactivateUser(id) {
    try { const r = await apiJson(`/api/admin/users/${id}/reactivate`, { method: 'POST' }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
}
async function adminToggleRole(id, role) {
    try { const r = await apiJson(`/api/admin/users/${id}/role`, { method: 'POST', body: JSON.stringify({ role }) }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
}
function adminDeleteUser(id, email) {
    openConfirmModal(
        'Delete User Account',
        `Permanently delete ${email}? This action is recorded in the audit log.`,
        async () => {
            try {
                const r = await apiJson(`/api/admin/users/${id}`, { method: 'DELETE' });
                showToast(r.message);
                loadAdminUsers();
            } catch (e) { showToast(e.message, 'error'); }
        }
    );
}

function openCreateAdminModal() { openModal('create-admin-modal'); }
const createAdminForm = document.getElementById('create-admin-form');
if (createAdminForm) {
    createAdminForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
            const r = await apiJson('/api/admin/create-admin', {
                method: 'POST',
                body: JSON.stringify({
                    fullname: document.getElementById('ca-fullname').value,
                    email: document.getElementById('ca-email').value,
                    role: document.getElementById('ca-role').value,
                    password: document.getElementById('ca-password').value,
                }),
            });
            closeModal('create-admin-modal');
            createAdminForm.reset();
            showToast(r.message);
            loadAdminUsers();
        } catch (err) {
            showToast(err.message, 'error');
        }
    });
}

async function loadAdminSupport() {
    const status = encodeURIComponent(document.getElementById('admin-support-filter').value || '');
    const items = await apiJson(`/api/admin/support?status=${status}`);
    const container = document.getElementById('admin-support-list');
    if (!items.length) {
        container.innerHTML = `<div class="glass-card empty-state"><p>No support tickets match this filter.</p></div>`;
        return;
    }
    container.innerHTML = items.map(t => `
        <div class="glass-card">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div><strong>#${t.id}: ${escapeHtml(t.subject)}</strong> <span style="font-size:12.5px; color:var(--text-muted);">by ${escapeHtml(t.name)} (${escapeHtml(t.email)})</span></div>
                <span class="badge">${escapeHtml(t.status)}</span>
            </div>
            <p style="font-size:13.5px; margin-top:8px; color:var(--text-secondary);">${escapeHtml(t.description)}</p>
            <div style="margin-top:10px; display:flex; flex-direction:column; gap:6px;">
                ${t.messages.map(m => `<div style="font-size:12.5px; padding:7px 10px; border-radius:8px; background:var(--glass-subtle);"><strong>${escapeHtml(m.sender_name)} ${m.is_internal_note ? '(Internal Note)' : ''}:</strong> ${escapeHtml(m.message)}</div>`).join('')}
            </div>
            <div style="margin-top:12px; display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
                <select id="sup-st-${t.id}" style="padding:7px 10px; border-radius:8px; border:1px solid var(--glass-line); background:var(--glass-subtle); color:var(--text-primary);">
                    ${['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed'].map(s => `<option value="${s}" ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
                <input type="text" id="sup-msg-${t.id}" placeholder="Response or internal note..." style="flex:1; min-width:200px; padding:7px 10px; border-radius:8px; border:1px solid var(--glass-line); background:var(--glass-subtle); color:var(--text-primary);">
                <label style="font-size:12px; display:flex; align-items:center; gap:4px;"><input type="checkbox" id="sup-int-${t.id}"> Internal note</label>
                <button class="btn btn-primary btn-sm" onclick="adminUpdateTicket(${t.id})">Update Ticket</button>
            </div>
        </div>
    `).join('');
}

async function adminUpdateTicket(id) {
    try {
        const res = await apiJson(`/api/admin/support/${id}/update`, {
            method: 'POST',
            body: JSON.stringify({
                status: document.getElementById(`sup-st-${id}`).value,
                message: document.getElementById(`sup-msg-${id}`).value,
                is_internal_note: document.getElementById(`sup-int-${id}`).checked,
            }),
        });
        showToast(res.message);
        loadAdminSupport();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function loadAdminAuditLogs() {
    const logs = await apiJson('/api/admin/audit-logs?limit=100');
    document.getElementById('admin-audit-tbody').innerHTML = logs.map(l => `
        <tr>
            <td>${l.created_at ? new Date(l.created_at).toLocaleString() : ''}</td>
            <td><span class="badge">${escapeHtml(l.event_type)}</span></td>
            <td>${escapeHtml(l.actor_email || 'system')}</td>
            <td>${escapeHtml(l.target_email || '—')}</td>
            <td>${escapeHtml(l.details || '')}</td>
            <td>${escapeHtml(l.ip_address || '')}</td>
        </tr>
    `).join('');
}

// --- NOTION-STYLE NOTES ---

let notesList = [];
let activeNoteId = null;
let activeNoteImageUrl = '';
let activeNoteImagePosition = 'none';
let pendingNoteSubjectId = null;

function openNoteFromDashboard(noteId = null, initialMode = null) {
    pendingNoteSubjectId = null;
    switchView('notes');
    openNoteEditor(noteId, initialMode);
}

function openNoteForSubject(subjectId) {
    pendingNoteSubjectId = subjectId || null;
    switchView('notes');
    openNoteEditor(null, 'write');
}

function renderSubjectNotes(subjectId) {
    const grid = document.getElementById('subject-notes-grid');
    if (!grid) return;
    const subjectNotes = (notesList || []).filter(n => n.subject_id === subjectId);
    if (!subjectNotes.length) {
        grid.innerHTML = `<div class="glass-card empty-state" style="grid-column:1/-1;"><p style="color:var(--text-muted);">No notes for this subject yet. Click <strong>+ New Note</strong> to write one.</p></div>`;
        return;
    }
    grid.innerHTML = renderNotesCardsHtml(subjectNotes, true);
}

function syncNoteSubjectDropdowns() {
    const filterEl = document.getElementById('notes-subject-filter');
    const selectEl = document.getElementById('note-subject-select');
    if (filterEl) {
        const cur = filterEl.value;
        filterEl.innerHTML = `<option value="">All Subjects</option>` +
            subjects.map(s => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join('');
        filterEl.value = cur;
    }
    if (selectEl) {
        const cur = selectEl.value;
        selectEl.innerHTML = `<option value="">Personal / General</option>` +
            subjects.map(s => `<option value="${s.id}">${escapeHtml(s.title)}</option>`).join('');
        selectEl.value = cur;
    }
}

function stripNoteMarkdownForCard(raw) {
    return (raw || '')
        .replace(/!\[([^\]]*)\]\([^)\s]+\)/g, '$1')
        .replace(/\[([^\]]+)\]\(https?:\/\/[^)\s]+\)/g, '$1')
        .replace(/\[\[link\|([^|\]]+)\|https?:\/\/[^\]]+\]\]/g, '$1')
        .replace(/[#*`$>]/g, '')
        .trim();
}

function renderNotesCardsHtml(list, fromDashboard = false) {
    const openFn = fromDashboard ? 'openNoteFromDashboard' : 'openNoteEditor';
    return list.map(n => `
        <div class="glass-card note-card" onclick="${openFn}(${n.id})">
            <div>
                ${n.subject_title ? `<span class="badge" style="margin-bottom:8px;">${escapeHtml(n.subject_title)}</span>` : ''}
                <h3 style="font-size:17px; word-break:break-word;">${escapeHtml(n.title)}</h3>
                <p style="font-size:13px; color:var(--text-muted); margin-top:6px;">${escapeHtml(stripNoteMarkdownForCard(n.content).slice(0, 90)) || 'Empty page'}</p>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; padding-top:10px; border-top:1px solid var(--glass-line);" onclick="event.stopPropagation()">
                <span style="font-size:11.5px; color:var(--text-muted);">${n.updated_at ? new Date(n.updated_at).toLocaleDateString() : ''}</span>
                <div class="row-actions">
                    <button class="icon-btn" title="Edit Note" aria-label="Edit Note" onclick="${openFn}(${n.id}, 'write')">${ICONS.edit}</button>
                    <button class="icon-btn danger" title="Delete Note" aria-label="Delete Note" onclick="requestDeleteNote(${n.id}, '${escapeHtml(n.title)}')">${ICONS.trash}</button>
                </div>
            </div>
        </div>
    `).join('');
}

async function loadNotes() {
    syncNoteSubjectDropdowns();
    const q = encodeURIComponent((document.getElementById('notes-search-input') || {}).value || '');
    const subId = encodeURIComponent((document.getElementById('notes-subject-filter') || {}).value || '');
    try {
        notesList = await apiJson(`/api/notes?q=${q}&subject_id=${subId}`);

        const grid = document.getElementById('notes-grid');
        if (grid) {
            if (!notesList.length) {
                grid.innerHTML = `<div class="glass-card empty-state" style="grid-column:1/-1;"><h3>No notes yet</h3><p>Click <strong>+ New Note</strong> to write with headings, code, formulas, and embedded links.</p></div>`;
            } else {
                grid.innerHTML = renderNotesCardsHtml(notesList, false);
            }
        }

        const dashGrid = document.getElementById('dash-notes-grid');
        if (dashGrid && !q && !subId) {
            if (!notesList.length) {
                dashGrid.innerHTML = `<div class="glass-card empty-state" style="grid-column:1/-1;"><h3>No notes yet</h3><p>Click <strong>+ Add Note</strong> to start writing your first note.</p></div>`;
            } else {
                dashGrid.innerHTML = renderNotesCardsHtml(notesList.slice(0, 6), true);
            }
        }
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openNoteEditor(noteId = null, initialMode = null) {
    syncNoteSubjectDropdowns();
    activeNoteId = noteId;
    document.getElementById('notes-list-view').style.display = 'none';
    document.getElementById('note-workspace-view').style.display = 'block';

    if (noteId) {
        const note = notesList.find(n => n.id === noteId);
        if (!note) return;
        document.getElementById('note-title-input').value = note.title || '';
        activeNoteImageUrl = note.image_url || '';
        activeNoteImagePosition = note.image_position || 'none';
        document.getElementById('note-content-input').value = note.content || '';
        document.getElementById('note-delete-btn').style.display = 'inline-flex';
        setNoteMode(initialMode || 'read');
    } else {
        document.getElementById('note-title-input').value = '';
        activeNoteImageUrl = '';
        activeNoteImagePosition = 'none';
        document.getElementById('note-content-input').value = '';
        document.getElementById('note-delete-btn').style.display = 'none';
        setNoteMode('write');
    }
}

function closeNoteWorkspace() {
    activeNoteId = null;
    document.getElementById('note-workspace-view').style.display = 'none';
    document.getElementById('notes-list-view').style.display = 'block';
    loadNotes();
}

function setNoteMode(mode) {
    const isWrite = mode === 'write';
    document.getElementById('note-btn-read').classList.toggle('active', !isWrite);
    document.getElementById('note-btn-write').classList.toggle('active', isWrite);
    document.getElementById('note-read-pane').style.display = isWrite ? 'none' : 'block';
    document.getElementById('note-write-pane').style.display = isWrite ? 'block' : 'none';
    document.getElementById('note-save-btn').style.display = isWrite ? 'inline-flex' : 'none';
    if (!isWrite) {
        renderActiveNotePreview();
    }
}

function renderActiveNotePreview() {
    const title = document.getElementById('note-title-input').value.trim() || 'Untitled Note';
    const content = document.getElementById('note-content-input').value || '';
    const imgUrl = activeNoteImageUrl;
    const imgPos = activeNoteImagePosition;
    const noteObj = activeNoteId ? notesList.find(n => n.id === activeNoteId) : null;
    const subLabel = noteObj && noteObj.subject_title ? noteObj.subject_title : '';

    document.getElementById('note-read-title').textContent = title;
    const subBadge = document.getElementById('note-read-subject');
    if (subLabel) {
        subBadge.textContent = subLabel;
        subBadge.style.display = 'inline-flex';
    } else {
        subBadge.style.display = 'none';
    }

    document.getElementById('note-read-date').textContent = noteObj && noteObj.updated_at
        ? `Updated ${new Date(noteObj.updated_at).toLocaleString()}`
        : 'Draft';

    const topImg = document.getElementById('note-read-img-top');
    const botImg = document.getElementById('note-read-img-bottom');
    if (topImg) topImg.style.display = 'none';
    if (botImg) botImg.style.display = 'none';
    if (imgUrl && imgPos === 'top' && topImg) {
        topImg.src = imgUrl;
        topImg.style.display = 'block';
    } else if (imgUrl && imgPos === 'bottom' && botImg) {
        botImg.src = imgUrl;
        botImg.style.display = 'block';
    }

    const bodyEl = document.getElementById('note-read-body');
    bodyEl.innerHTML = renderNoteMarkdown(content);

    // Render KaTeX formulas if KaTeX is loaded
    if (window.katex) {
        bodyEl.querySelectorAll('.math-expr').forEach(el => {
            const expr = el.getAttribute('data-math') || '';
            const displayMode = el.getAttribute('data-display') === 'true';
            try {
                window.katex.render(expr, el, { displayMode, throwOnError: false });
            } catch {
                el.textContent = expr;
            }
        });
    }
}

function renderNoteMarkdown(raw) {
    if (!raw.trim()) return `<p style="color:var(--text-muted);">Nothing written yet. Switch to <strong>Write</strong> to start typing.</p>`;

    const blocks = [];
    let text = raw;

    // 1. Extract fenced code blocks ```lang ... ```
    text = text.replace(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
        const idx = blocks.length;
        const safeCode = escapeHtml(code.replace(/\n$/, ''));
        blocks.push(
            `<div class="note-code-wrap"><div class="note-code-head"><span>${escapeHtml(lang || 'code')}</span><button type="button" class="note-tool-btn" style="color:#f4f4f5;" onclick="copyCodeBlock(this)">Copy</button></div><pre><code>${safeCode}</code></pre></div>`
        );
        return `\n@@BLOCK_${idx}@@\n`;
    });

    // 2. Extract display math $$ ... $$
    text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => {
        const idx = blocks.length;
        blocks.push(`<div class="note-math-block"><span class="math-expr" data-display="true" data-math="${escapeHtml(expr.trim())}">${escapeHtml(expr.trim())}</span></div>`);
        return `\n@@BLOCK_${idx}@@\n`;
    });

    // 3. Process line-by-line safely
    const lines = text.split('\n');
    let html = '';
    let inList = false;

    function formatInline(line) {
        let s = escapeHtml(line);
        // Inline math $...$
        s = s.replace(/\$([^$\n]+?)\$/g, (_, expr) => `<span class="math-expr" data-display="false" data-math="${expr}">${expr}</span>`);
        // Inline images ![alt](url)
        s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, url) => `<img class="note-inline-img" src="${url}" alt="${alt}">`);
        // Links [label](url)
        s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
        // Inline code `code`
        s = s.replace(/`([^`]+)`/g, `<code style="padding:2px 6px; border-radius:6px; background:var(--accent-soft); font-family:monospace; font-size:0.9em;">$1</code>`);
        // Bold & Italic
        s = s.replace(/\*\*([^*]+)\*\*/g, `<strong>$1</strong>`);
        s = s.replace(/\*([^*]+)\*/g, `<em>$1</em>`);
        return s;
    }

    for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        const trimmed = line.trim();

        const blockMatch = trimmed.match(/^@@BLOCK_(\d+)@@$/);
        if (blockMatch) {
            if (inList) { html += '</ul>'; inList = false; }
            html += blocks[Number(blockMatch[1])];
            continue;
        }

        // Embedded Link: [[link|Title|https://...]] -> clean colored word
        const embedMatch = trimmed.match(/^\[\[link\|([^|\]]+)\|(https?:\/\/[^\]]+)\]\]$/);
        if (embedMatch) {
            if (inList) { html += '</ul>'; inList = false; }
            html += `<p><a href="${escapeHtml(embedMatch[2])}" target="_blank" rel="noopener noreferrer">${escapeHtml(embedMatch[1])}</a></p>`;
            continue;
        }

        if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
            if (!inList) { html += '<ul>'; inList = true; }
            html += `<li>${formatInline(trimmed.slice(2))}</li>`;
            continue;
        }
        if (inList) { html += '</ul>'; inList = false; }

        if (!trimmed) continue;
        if (trimmed.startsWith('###### ')) html += `<h6>${formatInline(trimmed.slice(7))}</h6>`;
        else if (trimmed.startsWith('##### ')) html += `<h5>${formatInline(trimmed.slice(6))}</h5>`;
        else if (trimmed.startsWith('#### ')) html += `<h4>${formatInline(trimmed.slice(5))}</h4>`;
        else if (trimmed.startsWith('### ')) html += `<h3>${formatInline(trimmed.slice(4))}</h3>`;
        else if (trimmed.startsWith('## ')) html += `<h2>${formatInline(trimmed.slice(3))}</h2>`;
        else if (trimmed.startsWith('# ')) html += `<h1>${formatInline(trimmed.slice(2))}</h1>`;
        else if (trimmed.startsWith('> ')) html += `<blockquote>${formatInline(trimmed.slice(2))}</blockquote>`;
        else html += `<p>${formatInline(trimmed)}</p>`;
    }
    if (inList) html += '</ul>';
    return html;
}

function copyCodeBlock(btn) {
    const pre = btn.closest('.note-code-wrap').querySelector('pre');
    if (!pre) return;
    navigator.clipboard.writeText(pre.textContent).then(() => showToast('Code copied.'));
}

function insertNoteSnippet(prefix, suffix) {
    const ta = document.getElementById('note-content-input');
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const selected = ta.value.slice(start, end) || '';
    const replacement = prefix + selected + suffix;
    ta.setRangeText(replacement, start, end, 'end');
    ta.focus();
}

function insertNoteCode() {
    insertNoteSnippet('\n```python\n# Write your code here\n', '\n```\n');
}

function insertNoteFormula() {
    insertNoteSnippet('\n$$\n', 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}\n$$\n');
}

function insertNoteLink() {
    const title = prompt('Visible link word/text:', 'Reference');
    if (!title) return;
    const url = prompt('Paste URL (https://...):', 'https://');
    if (!url || !url.startsWith('http')) {
        showToast('Please enter a valid http(s) URL.', 'error');
        return;
    }
    insertNoteSnippet(`[${title}](${url})`, '');
}

async function saveCurrentNote() {
    const title = document.getElementById('note-title-input').value.trim();
    if (!title) {
        showToast('Please enter a note title.', 'error');
        return;
    }
    const existingNote = activeNoteId ? notesList.find(n => n.id === activeNoteId) : null;
    const payload = {
        title,
        subject_id: existingNote ? existingNote.subject_id : pendingNoteSubjectId,
        image_url: activeNoteImageUrl,
        image_position: activeNoteImagePosition || 'none',
        content: document.getElementById('note-content-input').value,
    };
    try {
        let res;
        if (activeNoteId) {
            res = await apiJson(`/api/notes/${activeNoteId}`, { method: 'PUT', body: JSON.stringify(payload) });
        } else {
            res = await apiJson('/api/notes', { method: 'POST', body: JSON.stringify(payload) });
            activeNoteId = res.note.id;
            pendingNoteSubjectId = null;
            document.getElementById('note-delete-btn').style.display = 'inline-flex';
        }
        const idx = notesList.findIndex(n => n.id === res.note.id);
        if (idx >= 0) notesList[idx] = res.note;
        else notesList.unshift(res.note);
        showToast('Note saved.');
        setNoteMode('read');
        loadNotes();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function requestDeleteCurrentNote() {
    if (!activeNoteId) return;
    const title = document.getElementById('note-title-input').value.trim() || 'this note';
    requestDeleteNote(activeNoteId, title, true);
}

function requestDeleteNote(noteId, title, fromWorkspace = false) {
    openConfirmModal(
        'Delete Note',
        `Are you sure you want to delete "${title}"?`,
        async () => {
            try {
                await apiJson(`/api/notes/${noteId}`, { method: 'DELETE' });
                showToast('Note deleted.');
                if (fromWorkspace) closeNoteWorkspace();
                else loadNotes();
            } catch (err) {
                showToast(err.message, 'error');
            }
        }
    );
}

function getNoteDraftKey(noteId) {
    return `mustudy_note_draft_${noteId || 'new'}`;
}

function saveNoteDraft() {
    const titleEl = document.getElementById('note-title-input');
    const contentEl = document.getElementById('note-content-input');
    if (!titleEl || !contentEl) return;
    localStorage.setItem(getNoteDraftKey(activeNoteId), JSON.stringify({
        title: titleEl.value,
        content: contentEl.value,
        savedAt: Date.now(),
    }));
}

function clearNoteDraft(noteId) {
    localStorage.removeItem(getNoteDraftKey(noteId));
}

document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const searchEl = document.getElementById('global-search-input');
        if (searchEl) {
            searchEl.focus();
            searchEl.select();
        }
    }
    if (mod && e.key.toLowerCase() === 's') {
        const ws = document.getElementById('note-workspace-view');
        const writePane = document.getElementById('note-write-pane');
        if (ws && ws.style.display !== 'none' && writePane && writePane.style.display !== 'none') {
            e.preventDefault();
            saveCurrentNote();
        }
    }
});

document.addEventListener('DOMContentLoaded', () => {
    loadInitialData();
    const titleEl = document.getElementById('note-title-input');
    const contentEl = document.getElementById('note-content-input');
    if (titleEl) titleEl.addEventListener('input', saveNoteDraft);
    if (contentEl) contentEl.addEventListener('input', saveNoteDraft);
});