let currentUser = null;
let subjects = [];
let activeSubjectId = null;
let activeReaderMaterialId = null;
let previewFloating = false;

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3600);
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

function toggleSidebarCollapse() {
    document.getElementById('sidebar').classList.toggle('collapsed');
}

function switchView(viewName) {
    document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
    const target = document.getElementById(`view-${viewName}`);
    if (target) target.classList.add('active');

    document.querySelectorAll('.nav-item').forEach(n => {
        n.classList.toggle('active', n.dataset.view === viewName);
    });
    document.getElementById('sidebar').classList.remove('mobile-open');

    if (viewName === 'library') loadLibrary();
    if (viewName === 'bookmarks') loadBookmarks();
    if (viewName === 'profile') loadProfile();
    if (viewName === 'support') loadMySupport();
    if (viewName === 'admin') switchAdminTab('overview');
}

function applyPreferences(prefs) {
    const appearance = (prefs && prefs.appearance) || {};
    const theme = appearance.theme || localStorage.getItem('mustudy_theme') || 'light';
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('mustudy_theme', theme);

    const topBtn = document.getElementById('theme-toggle-top');
    if (topBtn) topBtn.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';

    document.body.classList.toggle('reduce-motion', Boolean(appearance.reduce_motion));
    document.body.classList.toggle('compact-density', Boolean(appearance.compact_density));

    const learning = (prefs && prefs.learning) || {};
    previewFloating = learning.default_preview_mode === 'floating';
    const banner = document.getElementById('onboarding-banner');
    if (banner) {
        banner.style.display = learning.show_onboarding_tips === false ? 'none' : 'block';
    }

    // Sync settings controls
    const setTheme = document.getElementById('set-theme');
    if (setTheme) setTheme.value = theme;
    const setMotion = document.getElementById('set-reduce-motion');
    if (setMotion) setMotion.value = String(Boolean(appearance.reduce_motion));
    const setCompact = document.getElementById('set-compact');
    if (setCompact) setCompact.value = String(Boolean(appearance.compact_density));
    const setPreview = document.getElementById('set-preview-mode');
    if (setPreview) setPreview.value = learning.default_preview_mode || 'side_panel';
    const setHighlight = document.getElementById('set-auto-highlight');
    if (setHighlight) setHighlight.value = String(learning.auto_highlight_concepts !== false);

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
        learning: {
            default_preview_mode: document.getElementById('set-preview-mode').value,
            auto_highlight_concepts: document.getElementById('set-auto-highlight').value === 'true',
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
        showToast('Preferences saved.');
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function dismissOnboarding() {
    await savePreferences({ learning: { show_onboarding_tips: false } });
}

async function handleLogout() {
    await fetch('/api/logout', { method: 'POST' });
    window.location.href = '/';
}

// --- INITIALIZATION & DATA LOADING ---

async function loadInitialData() {
    try {
        const me = await apiJson('/api/me');
        currentUser = me.user;
        applyPreferences(currentUser.preferences);
        await refreshSubjectsAndStats();
        await loadRecentMaterials();
    } catch (err) {
        console.error(err);
    }
}

async function refreshSubjectsAndStats() {
    subjects = await apiJson('/api/subjects');
    const bms = await apiJson('/api/bookmarks');

    let matCount = 0;
    let conCount = 0;
    subjects.forEach(s => {
        matCount += (s.materials || []).length;
        conCount += (s.concepts || []).length;
    });

    document.getElementById('stat-subjects').textContent = subjects.length;
    document.getElementById('stat-materials').textContent = matCount;
    document.getElementById('stat-concepts').textContent = conCount;
    document.getElementById('stat-bookmarks').textContent = (bms.materials.length + bms.concepts.length);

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
        container.innerHTML = `<div class="glass-card empty-state" style="grid-column:1/-1;"><h3>No subjects yet</h3><p>Create your first subject folder to organize lecture notes, links, and interactive concepts.</p></div>`;
        return;
    }
    container.innerHTML = list.map(s => `
        <div class="glass-card subject-card" onclick="openSubjectDetail(${s.id})">
            <div>
                <span class="subject-badge">${escapeHtml(s.code || 'SUBJECT')}</span>
                <h3 style="margin-top:10px; font-size:17px;">${escapeHtml(s.title)}</h3>
                <p style="font-size:13px; color:var(--text-secondary); margin-top:5px;">${escapeHtml(s.description || 'Structured course materials & concepts')}</p>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:12.5px; color:var(--text-muted); padding-top:10px; border-top:1px solid var(--glass-line);">
                <span>${s.materials.length} materials &bull; ${s.concepts.length} concepts</span>
                <div style="display:flex; gap:6px;" onclick="event.stopPropagation()">
                    <button class="btn btn-glass btn-sm" onclick="openSubjectModal(true, ${s.id})">Edit</button>
                    <button class="btn btn-danger btn-sm" onclick="deleteSubject(${s.id})">Del</button>
                </div>
            </div>
        </div>
    `).join('');
}

async function loadRecentMaterials() {
    const container = document.getElementById('recent-materials-list');
    if (!container) return;
    try {
        const items = await apiJson('/api/recent');
        if (!items.length) {
            container.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">No recently opened materials yet.</p>`;
            return;
        }
        container.innerHTML = items.map(m => `
            <div class="resource-card" style="cursor:pointer;" onclick="openSubjectAndMaterial(${m.subject_id}, ${m.id})">
                <div style="font-weight:600; font-size:13.5px;">${escapeHtml(m.title)}</div>
                <div style="font-size:12px; color:var(--text-muted); margin-top:3px;">${escapeHtml(m.subject_title)} &bull; ${escapeHtml(m.material_type)}</div>
            </div>
        `).join('');
    } catch {
        container.innerHTML = '';
    }
}

function openSubjectAndMaterial(subjectId, materialId) {
    openSubjectDetail(subjectId);
    openMaterialReader(materialId);
}

// --- SUBJECT DETAIL & INTERACTIVE WORD-LEVEL CONCEPT DISCOVERY ---

function openSubjectDetail(subjectId) {
    activeSubjectId = subjectId;
    activeReaderMaterialId = null;
    document.getElementById('material-reader-card').style.display = 'none';
    switchView('subject-detail');
    renderSubjectDetail();
}

function renderSubjectDetail() {
    const subject = subjects.find(s => s.id === activeSubjectId);
    if (!subject) return;

    document.getElementById('detail-subject-code').textContent = subject.code || 'COURSE';
    document.getElementById('detail-subject-title').textContent = subject.title;
    document.getElementById('detail-subject-desc').textContent = subject.description || 'Click any material to read or launch, and link words to multi-resource concept previews.';

    const catFilter = document.getElementById('subject-cat-filter').value;
    const mats = subject.materials.filter(m => !catFilter || m.category === catFilter);
    const matList = document.getElementById('subject-materials-list');

    if (!mats.length) {
        matList.innerHTML = `<div class="empty-state"><p>No materials in this category yet. Click <strong>+ Add Material</strong> above.</p></div>`;
    } else {
        matList.innerHTML = mats.map(m => `
            <div class="resource-card" style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
                <div style="min-width:0; flex:1;">
                    <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span class="badge badge-blue">${escapeHtml(m.material_type)}</span>
                        <span style="font-size:12px; color:var(--text-muted);">${escapeHtml(m.category)}</span>
                    </div>
                    <div style="font-weight:600; font-size:15px; margin-top:5px;">${escapeHtml(m.title)}</div>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                    <button class="btn btn-primary btn-sm" onclick="openMaterialReader(${m.id})">Open</button>
                    <button class="btn btn-glass btn-sm" onclick="toggleBookmark('material', ${m.id})">${m.is_bookmarked ? 'Starred' : 'Bookmark'}</button>
                    <button class="btn btn-glass btn-sm" onclick="openMaterialModal(true, ${m.id})">Edit</button>
                    <button class="btn btn-danger btn-sm" onclick="deleteMaterial(${m.id})">Del</button>
                </div>
            </div>
        `).join('');
    }

    const conList = document.getElementById('subject-concepts-list');
    if (!subject.concepts.length) {
        conList.innerHTML = `<p style="font-size:13px; color:var(--text-muted);">No concepts defined yet. Add a concept word to enable interactive previews.</p>`;
    } else {
        conList.innerHTML = subject.concepts.map(c => `
            <div class="resource-card">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <strong style="color:var(--accent); cursor:pointer;" onclick="openConceptPreview(${c.id})">${escapeHtml(c.term)}</strong>
                    <span class="badge badge-green">${c.resources.length} res</span>
                </div>
                <p style="font-size:12.5px; color:var(--text-secondary); margin-top:4px;">${escapeHtml(c.summary || 'Click to inspect resources')}</p>
                <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                    <button class="btn btn-glass btn-sm" onclick="openConceptPreview(${c.id})">Preview</button>
                    <button class="btn btn-glass btn-sm" onclick="openAddConceptResourceModal(${c.id})">+ Resource</button>
                    <button class="btn btn-danger btn-sm" onclick="deleteConcept(${c.id})">Del</button>
                </div>
            </div>
        `).join('');
    }

    if (activeReaderMaterialId) {
        openMaterialReader(activeReaderMaterialId, false);
    }
}

async function openMaterialReader(materialId, trackAccess = true) {
    const subject = subjects.find(s => s.id === activeSubjectId);
    if (!subject) return;
    const material = subject.materials.find(m => m.id === materialId);
    if (!material) return;

    activeReaderMaterialId = materialId;
    if (trackAccess) {
        apiJson(`/api/materials/${materialId}/access`, { method: 'POST' }).then(loadRecentMaterials).catch(() => {});
    }

    const card = document.getElementById('material-reader-card');
    card.style.display = 'block';
    document.getElementById('reader-type-badge').textContent = material.material_type || 'Material';
    document.getElementById('reader-title').textContent = material.title;

    const extBtn = document.getElementById('reader-external-btn');
    if (material.url) {
        extBtn.style.display = 'inline-flex';
        extBtn.onclick = () => window.open(material.url, '_blank', 'noopener,noreferrer');
    } else {
        extBtn.style.display = 'none';
    }

    const bodyEl = document.getElementById('reader-body');
    const rawText = material.content || material.description || (material.url ? `External resource linked at: ${material.url}` : 'No study notes added for this material yet.');
    const autoHighlight = !(currentUser && currentUser.preferences && currentUser.preferences.learning && currentUser.preferences.learning.auto_highlight_concepts === false);

    if (!autoHighlight || !subject.concepts.length) {
        bodyEl.textContent = rawText;
        return;
    }

    // Build safe highlighted HTML from database concepts (longest terms first)
    const tokenMap = [];
    subject.concepts.forEach(c => {
        const terms = [c.term, ...(c.aliases ? c.aliases.split(',').map(a => a.trim()) : [])].filter(Boolean);
        terms.forEach(t => tokenMap.push({ term: t, conceptId: c.id }));
    });
    tokenMap.sort((a, b) => b.term.length - a.term.length);

    const escapedText = escapeHtml(rawText);
    if (!tokenMap.length) {
        bodyEl.innerHTML = escapedText;
        return;
    }

    const escapedPatterns = tokenMap.map(item => item.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const regex = new RegExp(`\\b(${escapedPatterns.join('|')})\\b`, 'gi');

    bodyEl.innerHTML = escapedText.replace(regex, (match) => {
        const found = tokenMap.find(item => item.term.toLowerCase() === match.toLowerCase());
        if (!found) return match;
        return `<span class="concept-token" role="button" tabindex="0" onclick="openConceptPreview(${found.conceptId})">${match}</span>`;
    });
}

function closeMaterialReader() {
    activeReaderMaterialId = null;
    document.getElementById('material-reader-card').style.display = 'none';
}

function toEmbedVideoUrl(url) {
    if (!url) return null;
    const ytMatch = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
    if (ytMatch) return `https://www.youtube.com/embed/${ytMatch[1]}`;
    const vimeoMatch = url.match(/vimeo\.com\/(\d+)/);
    if (vimeoMatch) return `https://player.vimeo.com/video/${vimeoMatch[1]}`;
    return null;
}

function openConceptPreview(conceptId) {
    let concept = null;
    for (const s of subjects) {
        const found = (s.concepts || []).find(c => c.id === conceptId);
        if (found) { concept = found; break; }
    }
    if (!concept) return;

    const panel = document.getElementById('concept-preview-panel');
    panel.classList.toggle('floating', previewFloating);
    panel.classList.add('open');

    document.getElementById('preview-concept-term').textContent = concept.term;
    const body = document.getElementById('preview-body');

    let html = `
        <div class="resource-card">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                <strong>Overview</strong>
                <button class="btn btn-glass btn-sm" onclick="toggleBookmark('concept', ${concept.id})">${concept.is_bookmarked ? 'Starred' : 'Bookmark'}</button>
            </div>
            <p style="font-size:13.5px; color:var(--text-secondary); margin-top:6px;">${escapeHtml(concept.summary || 'No summary provided.')}</p>
        </div>
        <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong style="font-size:14px;">Associated Resources (${concept.resources.length})</strong>
            <button class="btn btn-primary btn-sm" onclick="openAddConceptResourceModal(${concept.id})">+ Add Resource</button>
        </div>
    `;

    if (!concept.resources.length) {
        html += `<div class="empty-state" style="padding:20px;"><p>No resources attached yet. Click <strong>+ Add Resource</strong> to link notes, videos, PDFs, websites, or code.</p></div>`;
    } else {
        concept.resources.forEach(r => {
            html += `<div class="resource-card">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                    <span class="badge badge-blue">${escapeHtml(r.resource_type)}</span>
                    <button class="btn btn-danger btn-sm" onclick="deleteConceptResource(${r.id}, ${concept.id})">Remove</button>
                </div>
                <div style="font-weight:600; margin-top:6px;">${escapeHtml(r.title)}</div>
            `;

            if (r.resource_type === 'note') {
                html += `<p style="font-size:13.5px; color:var(--text-secondary); margin-top:6px; white-space:pre-wrap;">${escapeHtml(r.content || 'Empty note.')}</p>`;
            } else if (r.resource_type === 'code') {
                if (r.content) html += `<div class="code-block">${escapeHtml(r.content)}</div>`;
                if (r.url) html += `<p style="margin-top:8px;"><a class="btn btn-glass btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open GitHub / Code Link &nearr;</a></p>`;
            } else if (r.resource_type === 'video') {
                const embed = toEmbedVideoUrl(r.url);
                if (embed) {
                    html += `<iframe class="resource-embed" src="${escapeHtml(embed)}" allowfullscreen></iframe>`;
                }
                if (r.url) html += `<p style="margin-top:8px;"><a class="btn btn-glass btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Watch Externally &nearr;</a></p>`;
            } else if (r.resource_type === 'pdf') {
                if (r.url) {
                    html += `<iframe class="resource-embed" src="${escapeHtml(r.url)}"></iframe>
                             <p style="margin-top:8px; font-size:12px; color:var(--text-muted);">If preview is blocked by host, open directly:</p>
                             <a class="btn btn-glass btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Open PDF / Book &nearr;</a>`;
                } else {
                    html += `<p style="font-size:13px; color:var(--danger); margin-top:6px;">Resource URL unavailable.</p>`;
                }
            } else if (r.resource_type === 'website') {
                if (r.url) {
                    html += `<iframe class="resource-embed" src="${escapeHtml(r.url)}" sandbox="allow-scripts allow-same-origin"></iframe>
                             <p style="margin-top:8px; font-size:12px; color:var(--text-muted);">Some websites block embedding (X-Frame-Options). Fallback link:</p>
                             <a class="btn btn-glass btn-sm" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer">Visit Website &nearr;</a>`;
                } else {
                    html += `<p style="font-size:13px; color:var(--danger); margin-top:6px;">Website URL unavailable.</p>`;
                }
            }
            html += `</div>`;
        });
    }

    body.innerHTML = html;
}

function closeConceptPreview() {
    document.getElementById('concept-preview-panel').classList.remove('open');
}

function togglePreviewFloatMode() {
    previewFloating = !previewFloating;
    document.getElementById('concept-preview-panel').classList.toggle('floating', previewFloating);
}

// --- CRUD MODALS FOR SUBJECTS, MATERIALS, CONCEPTS ---

function openSubjectModal(isEdit = false, subjectId = null) {
    document.getElementById('subject-form').reset();
    document.getElementById('edit-subject-id').value = '';
    if (isEdit && subjectId) {
        const s = subjects.find(x => x.id === subjectId);
        if (!s) return;
        document.getElementById('subject-modal-title').textContent = 'Edit Subject';
        document.getElementById('edit-subject-id').value = s.id;
        document.getElementById('sub-title').value = s.title;
        document.getElementById('sub-code').value = s.code || '';
        document.getElementById('sub-desc').value = s.description || '';
    } else {
        document.getElementById('subject-modal-title').textContent = 'Create Subject';
    }
    openModal('subject-modal');
}

document.getElementById('subject-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-subject-id').value;
    const payload = {
        title: document.getElementById('sub-title').value,
        code: document.getElementById('sub-code').value,
        description: document.getElementById('sub-desc').value,
    };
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

async function deleteSubject(id) {
    if (!confirm('Delete this subject and all its materials & concepts?')) return;
    try {
        await apiJson(`/api/subjects/${id}`, { method: 'DELETE' });
        if (activeSubjectId === id) switchView('subjects');
        showToast('Subject deleted.');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openMaterialModal(isEdit = false, matId = null) {
    document.getElementById('material-form').reset();
    document.getElementById('edit-material-id').value = '';
    if (isEdit && matId) {
        const s = subjects.find(x => x.id === activeSubjectId);
        const m = s && s.materials.find(x => x.id === matId);
        if (!m) return;
        document.getElementById('material-modal-title').textContent = 'Edit Learning Material';
        document.getElementById('edit-material-id').value = m.id;
        document.getElementById('mat-title').value = m.title;
        document.getElementById('mat-category').value = m.category;
        document.getElementById('mat-type').value = m.material_type || 'link';
        document.getElementById('mat-url').value = m.url || '';
        document.getElementById('mat-content').value = m.content || '';
        document.getElementById('mat-tags').value = m.tags || '';
    } else {
        document.getElementById('material-modal-title').textContent = 'Add Learning Material';
    }
    openModal('material-modal');
}

document.getElementById('material-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-material-id').value;
    const payload = {
        subject_id: activeSubjectId,
        title: document.getElementById('mat-title').value,
        category: document.getElementById('mat-category').value,
        material_type: document.getElementById('mat-type').value,
        url: document.getElementById('mat-url').value,
        content: document.getElementById('mat-content').value,
        tags: document.getElementById('mat-tags').value,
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

async function deleteMaterial(id) {
    if (!confirm('Delete this learning material?')) return;
    try {
        await apiJson(`/api/materials/${id}`, { method: 'DELETE' });
        if (activeReaderMaterialId === id) closeMaterialReader();
        showToast('Material deleted.');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openConceptModal() {
    document.getElementById('concept-form').reset();
    document.getElementById('edit-concept-id').value = '';
    openModal('concept-modal');
}

document.getElementById('concept-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const resTitle = document.getElementById('con-res-title').value.trim();
    const resources = resTitle ? [{
        resource_type: document.getElementById('con-res-type').value,
        title: resTitle,
        url: document.getElementById('con-res-url').value,
        content: document.getElementById('con-res-content').value,
    }] : [];

    try {
        await apiJson('/api/concepts', {
            method: 'POST',
            body: JSON.stringify({
                subject_id: activeSubjectId,
                term: document.getElementById('con-term').value,
                aliases: document.getElementById('con-aliases').value,
                summary: document.getElementById('con-summary').value,
                resources,
            }),
        });
        closeModal('concept-modal');
        showToast('Concept saved.');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
});

async function deleteConcept(id) {
    if (!confirm('Delete this concept and all its attached resources?')) return;
    try {
        await apiJson(`/api/concepts/${id}`, { method: 'DELETE' });
        closeConceptPreview();
        showToast('Concept deleted.');
        await refreshSubjectsAndStats();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

function openAddConceptResourceModal(conceptId) {
    document.getElementById('concept-resource-form').reset();
    document.getElementById('cr-concept-id').value = conceptId;
    openModal('concept-resource-modal');
}

document.getElementById('concept-resource-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const conceptId = Number(document.getElementById('cr-concept-id').value);
    try {
        await apiJson(`/api/concepts/${conceptId}/resources`, {
            method: 'POST',
            body: JSON.stringify({
                resource_type: document.getElementById('cr-type').value,
                title: document.getElementById('cr-title').value,
                url: document.getElementById('cr-url').value,
                content: document.getElementById('cr-content').value,
            }),
        });
        closeModal('concept-resource-modal');
        showToast('Resource attached.');
        await refreshSubjectsAndStats();
        openConceptPreview(conceptId);
    } catch (err) {
        showToast(err.message, 'error');
    }
});

async function deleteConceptResource(resourceId, conceptId) {
    try {
        await apiJson(`/api/concept-resources/${resourceId}`, { method: 'DELETE' });
        showToast('Resource removed.');
        await refreshSubjectsAndStats();
        openConceptPreview(conceptId);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

// --- LIBRARY & BOOKMARKS ---

function runGlobalSearch() {
    const q = document.getElementById('global-search-input').value;
    document.getElementById('lib-search').value = q;
    switchView('library');
}

async function loadLibrary() {
    const q = encodeURIComponent(document.getElementById('lib-search').value || '');
    const cat = encodeURIComponent(document.getElementById('lib-category').value || '');
    const type = encodeURIComponent(document.getElementById('lib-type').value || '');
    const data = await apiJson(`/api/library?q=${q}&category=${cat}&type=${type}`);

    const container = document.getElementById('library-results');
    let html = '';
    if (!data.materials.length && !data.concepts.length) {
        container.innerHTML = `<div class="glass-card empty-state"><h3>No matching resources</h3><p>Try a different search keyword or clear filters.</p></div>`;
        return;
    }

    if (data.materials.length) {
        html += `<div class="glass-card"><h3 style="margin-bottom:12px;">Materials (${data.materials.length})</h3><div style="display:flex; flex-direction:column; gap:10px;">`;
        data.materials.forEach(m => {
            html += `<div class="resource-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div><strong>${escapeHtml(m.title)}</strong><div style="font-size:12px; color:var(--text-muted);">${escapeHtml(m.subject_title)} &bull; ${escapeHtml(m.material_type)}</div></div>
                <button class="btn btn-primary btn-sm" onclick="openSubjectAndMaterial(${m.subject_id}, ${m.id})">Open</button>
            </div>`;
        });
        html += `</div></div>`;
    }

    if (data.concepts.length) {
        html += `<div class="glass-card"><h3 style="margin-bottom:12px;">Concepts (${data.concepts.length})</h3><div style="display:flex; flex-direction:column; gap:10px;">`;
        data.concepts.forEach(c => {
            html += `<div class="resource-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                <div><strong style="color:var(--accent);">${escapeHtml(c.term)}</strong><div style="font-size:12px; color:var(--text-muted);">${escapeHtml(c.subject_title)} &bull; ${c.resources.length} resources</div></div>
                <button class="btn btn-glass btn-sm" onclick="openConceptPreview(${c.id})">Preview</button>
            </div>`;
        });
        html += `</div></div>`;
    }
    container.innerHTML = html;
}

async function toggleBookmark(kind, id) {
    try {
        const payload = kind === 'material' ? { material_id: id } : { concept_id: id };
        const res = await apiJson('/api/bookmarks/toggle', { method: 'POST', body: JSON.stringify(payload) });
        showToast(res.bookmarked ? 'Added to bookmarks.' : 'Removed from bookmarks.');
        await refreshSubjectsAndStats();
        if (kind === 'concept') openConceptPreview(id);
        if (document.getElementById('view-bookmarks').classList.contains('active')) loadBookmarks();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function loadBookmarks() {
    const data = await apiJson('/api/bookmarks');
    const container = document.getElementById('bookmarks-container');
    if (!data.materials.length && !data.concepts.length) {
        container.innerHTML = `<div class="glass-card empty-state"><h3>No bookmarks yet</h3><p>Star materials or concepts while studying to save them here.</p></div>`;
        return;
    }
    let html = '';
    data.materials.forEach(m => {
        html += `<div class="glass-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div><span class="badge badge-blue">Material</span> <strong style="margin-left:8px;">${escapeHtml(m.title)}</strong><div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${escapeHtml(m.subject_title)}</div></div>
            <div style="display:flex; gap:8px;">
                <button class="btn btn-primary btn-sm" onclick="openSubjectAndMaterial(${m.subject_id}, ${m.id})">Open</button>
                <button class="btn btn-glass btn-sm" onclick="toggleBookmark('material', ${m.id})">Remove</button>
            </div>
        </div>`;
    });
    data.concepts.forEach(c => {
        html += `<div class="glass-card" style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
            <div><span class="badge badge-green">Concept</span> <strong style="margin-left:8px;">${escapeHtml(c.term)}</strong><div style="font-size:12px; color:var(--text-muted); margin-top:4px;">${escapeHtml(c.subject_title)}</div></div>
            <div style="display:flex; gap:8px;">
                <button class="btn btn-glass btn-sm" onclick="openConceptPreview(${c.id})">Preview</button>
                <button class="btn btn-glass btn-sm" onclick="toggleBookmark('concept', ${c.id})">Remove</button>
            </div>
        </div>`;
    });
    container.innerHTML = html;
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
    document.getElementById('prof-avatar-url').value = u.avatar_url || '';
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
                avatar_url: document.getElementById('prof-avatar-url').value,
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

async function handleSelfDeleteAccount() {
    const password = document.getElementById('delete-acct-password').value;
    if (!password) { showToast('Enter your password to confirm account deletion.', 'error'); return; }
    if (!confirm('Permanently delete your account and all subjects? This cannot be undone.')) return;
    try {
        await apiJson('/api/profile/delete-account', { method: 'POST', body: JSON.stringify({ password }) });
        window.location.href = '/';
    } catch (err) {
        showToast(err.message, 'error');
    }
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
                <span class="badge badge-blue">${escapeHtml(t.status)}</span>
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
            <span class="badge ${u.is_verified ? 'badge-green' : 'badge-amber'}">${u.is_verified ? 'Verified' : 'Unverified'}</span>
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
            <td><span class="badge badge-blue">${escapeHtml(u.role)}</span></td>
            <td><span class="badge ${u.status === 'active' ? 'badge-green' : 'badge-red'}">${escapeHtml(u.status)}</span></td>
            <td>${u.is_verified ? 'Yes' : 'No'}</td>
            <td style="display:flex; gap:5px; flex-wrap:wrap;">
                <button class="btn btn-glass btn-sm" onclick="viewAdminUserDetail(${u.id})">View</button>
                ${!u.is_verified ? `<button class="btn btn-glass btn-sm" onclick="adminResendVerif(${u.id})">Resend OTP</button>` : ''}
                <button class="btn btn-glass btn-sm" onclick="adminInitiateReset(${u.id})">Send Reset</button>
                ${u.status === 'active'
                    ? `<button class="btn btn-danger btn-sm" onclick="adminSuspendUser(${u.id})">Suspend</button>`
                    : `<button class="btn btn-primary btn-sm" onclick="adminReactivateUser(${u.id})">Reactivate</button>`}
                ${myRole === 'SUPER_ADMIN' && u.role !== 'SUPER_ADMIN'
                    ? `<button class="btn btn-glass btn-sm" onclick="adminToggleRole(${u.id}, '${u.role === 'ADMIN' ? 'USER' : 'ADMIN'}')">${u.role === 'ADMIN' ? 'Demote' : 'Make Admin'}</button>`
                    : ''}
                <button class="btn btn-danger btn-sm" onclick="adminDeleteUser(${u.id}, '${escapeHtml(u.email)}')">Del</button>
            </td>
        </tr>
    `).join('');
}

async function viewAdminUserDetail(userId) {
    const u = await apiJson(`/api/admin/users/${userId}`);
    document.getElementById('admin-user-detail-body').innerHTML = `
        <p><strong>Name:</strong> ${escapeHtml(u.fullname)} &bull; <strong>Email:</strong> ${escapeHtml(u.email)}</p>
        <p style="margin-top:6px;"><strong>Role:</strong> ${escapeHtml(u.role)} &bull; <strong>Status:</strong> ${escapeHtml(u.status)} &bull; <strong>Subjects:</strong> ${u.subjects_count}</p>
        <p style="margin-top:6px;"><strong>University:</strong> ${escapeHtml(u.university || '—')} &bull; <strong>Programme:</strong> ${escapeHtml(u.programme || '—')}</p>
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
async function adminSuspendUser(id) {
    const reason = prompt('Reason for suspension:', 'Policy violation') || 'Administrative action';
    try { const r = await apiJson(`/api/admin/users/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason }) }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
}
async function adminReactivateUser(id) {
    try { const r = await apiJson(`/api/admin/users/${id}/reactivate`, { method: 'POST' }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
}
async function adminToggleRole(id, role) {
    try { const r = await apiJson(`/api/admin/users/${id}/role`, { method: 'POST', body: JSON.stringify({ role }) }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
}
async function adminDeleteUser(id, email) {
    if (!confirm(`Permanently delete ${email}? This action is audited.`)) return;
    try { const r = await apiJson(`/api/admin/users/${id}`, { method: 'DELETE' }); showToast(r.message); loadAdminUsers(); }
    catch (e) { showToast(e.message, 'error'); }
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
                <span class="badge badge-blue">${escapeHtml(t.status)}</span>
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
            <td><span class="badge badge-blue">${escapeHtml(l.event_type)}</span></td>
            <td>${escapeHtml(l.actor_email || 'system')}</td>
            <td>${escapeHtml(l.target_email || '—')}</td>
            <td>${escapeHtml(l.details || '')}</td>
            <td>${escapeHtml(l.ip_address || '')}</td>
        </tr>
    `).join('');
}

document.addEventListener('DOMContentLoaded', loadInitialData);