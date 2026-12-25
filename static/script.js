function _renderAuthThemeIcon(theme) {
    const btn = document.getElementById('theme-toggle-btn');
    if (!btn) return;
    btn.title = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    btn.setAttribute('aria-label', btn.title);
    btn.innerHTML = theme === 'dark'
        ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`
        : `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>`;
}

function initAuthTheme() {
    const saved = localStorage.getItem('mustudy_theme') || 'light';
    document.documentElement.setAttribute('data-theme', saved);
    _renderAuthThemeIcon(saved);
}

function toggleAuthTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('mustudy_theme', next);
    _renderAuthThemeIcon(next);
}

function showAlert(message, type = 'error') {
    const box = document.getElementById('auth-alert');
    if (!box) return;
    box.textContent = message;
    box.className = `alert-box show ${type}`;
}

function clearAlert() {
    const box = document.getElementById('auth-alert');
    if (box) box.className = 'alert-box';
}

const PANEL_SUBTITLES = {
    login: 'Sign in to your workspace',
    register: 'Create your academic account',
    verify: 'Verify your email address',
    forgot: 'Recover your password',
    reset: 'Set a new password',
    support: 'Account access & login support',
};

function showPanel(panelName) {
    clearAlert();
    document.querySelectorAll('.auth-panel').forEach(p => p.classList.remove('active'));
    const target = document.getElementById(`${panelName}-form`);
    if (target) target.classList.add('active');
    const sub = document.getElementById('form-subtitle');
    if (sub && PANEL_SUBTITLES[panelName]) {
        sub.textContent = PANEL_SUBTITLES[panelName];
    }
}

function togglePasswordVisibility(inputId) {
    const input = document.getElementById(inputId);
    if (input) input.type = input.type === 'password' ? 'text' : 'password';
}

function evaluatePasswordRules(inputId, rulesContainerId) {
    const val = (document.getElementById(inputId) || {}).value || '';
    const container = document.getElementById(rulesContainerId);
    if (!container) return false;

    const checks = {
        length: val.length >= 8,
        upper: /[A-Z]/.test(val),
        lower: /[a-z]/.test(val),
        number: /\d/.test(val),
        special: /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>/?`~]/.test(val),
    };

    Object.entries(checks).forEach(([rule, passed]) => {
        const el = container.querySelector(`[data-rule="${rule}"]`);
        if (el) el.classList.toggle('valid', passed);
    });
    return Object.values(checks).every(Boolean);
}

let resendCooldownTimer = null;
function startResendCooldown(seconds = 60) {
    const btn = document.getElementById('resend-code-btn');
    if (!btn) return;
    if (resendCooldownTimer) clearInterval(resendCooldownTimer);
    let left = seconds;
    btn.disabled = true;
    btn.textContent = `Resend code in ${left}s`;
    resendCooldownTimer = setInterval(() => {
        left -= 1;
        if (left <= 0) {
            clearInterval(resendCooldownTimer);
            btn.disabled = false;
            btn.textContent = 'Resend Verification Code';
        } else {
            btn.textContent = `Resend code in ${left}s`;
        }
    }, 1000);
}

async function handleResendCode() {
    const email = (document.getElementById('verify-email') || {}).value || '';
    if (!email) {
        showAlert('Enter your registered email address first.', 'error');
        return;
    }
    try {
        const res = await fetch('/api/resend-verification', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email }),
        });
        const data = await res.json();
        if (res.ok) {
            if (data.fallback_code) {
                document.getElementById('verify-code').value = data.fallback_code;
                showAlert(`${data.message} Code: ${data.fallback_code}`, 'success');
            } else {
                showAlert(data.message, 'success');
            }
            startResendCooldown(60);
        } else {
            showAlert(data.message || 'Unable to resend code.', 'error');
        }
    } catch {
        showAlert('Network error while resending code.', 'error');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    initAuthTheme();

    // Check for ?reset_token=...
    const params = new URLSearchParams(window.location.search);
    const resetToken = params.get('reset_token');
    if (resetToken && document.getElementById('reset-form')) {
        document.getElementById('reset-token').value = resetToken;
        showPanel('reset');
    }

    const loginForm = document.getElementById('login-form');
    if (loginForm) {
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const btn = loginForm.querySelector('.submit-btn');
            btn.disabled = true;
            btn.textContent = 'Signing In...';
            try {
                const res = await fetch('/api/login', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        identifier: document.getElementById('login-identifier').value,
                        password: document.getElementById('login-password').value,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    window.location.href = '/dashboard';
                } else if (data.code === 'EMAIL_NOT_VERIFIED') {
                    document.getElementById('verify-email').value = data.email || '';
                    showPanel('verify');
                    showAlert(data.message, 'error');
                } else {
                    showAlert(data.message || 'Sign in failed.', 'error');
                }
            } catch {
                showAlert('An error occurred during sign in.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Sign In';
            }
        });
    }

    const registerForm = document.getElementById('register-form');
    if (registerForm) {
        registerForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const password = document.getElementById('reg-password').value;
            const confirmPassword = document.getElementById('reg-confirm-password').value;
            if (!evaluatePasswordRules('reg-password', 'reg-rules')) {
                showAlert('Please satisfy all password requirements.', 'error');
                return;
            }
            if (password !== confirmPassword) {
                showAlert('Passwords do not match.', 'error');
                return;
            }

            const btn = registerForm.querySelector('.submit-btn');
            btn.disabled = true;
            btn.textContent = 'Creating Account...';
            try {
                const res = await fetch('/api/register', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        fullname: document.getElementById('reg-fullname').value,
                        email: document.getElementById('reg-email').value,
                        password,
                        confirm_password: confirmPassword,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    document.getElementById('verify-email').value = data.email;
                    registerForm.reset();
                    showPanel('verify');
                    if (data.fallback_code) {
                        document.getElementById('verify-code').value = data.fallback_code;
                        showAlert(`${data.message} Code: ${data.fallback_code}`, 'success');
                    } else {
                        showAlert(data.message, 'success');
                    }
                    startResendCooldown(60);
                } else {
                    showAlert(data.message || 'Registration failed.', 'error');
                }
            } catch {
                showAlert('Network error during registration.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Create Account';
            }
        });
    }

    const verifyForm = document.getElementById('verify-form');
    if (verifyForm) {
        verifyForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const btn = verifyForm.querySelector('.submit-btn');
            btn.disabled = true;
            btn.textContent = 'Verifying...';
            try {
                const res = await fetch('/api/verify-email', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: document.getElementById('verify-email').value,
                        code: document.getElementById('verify-code').value,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    showAlert(data.message, 'success');
                    setTimeout(() => { window.location.href = '/dashboard'; }, 600);
                } else {
                    showAlert(data.message || 'Verification failed.', 'error');
                }
            } catch {
                showAlert('Network error during verification.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Verify & Continue';
            }
        });
    }

    const forgotForm = document.getElementById('forgot-form');
    if (forgotForm) {
        forgotForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const btn = forgotForm.querySelector('.submit-btn');
            btn.disabled = true;
            btn.textContent = 'Sending...';
            try {
                const res = await fetch('/api/forgot-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: document.getElementById('forgot-email').value }),
                });
                const data = await res.json();
                showAlert(data.message, res.ok ? 'success' : 'error');
            } catch {
                showAlert('Network error.', 'error');
            } finally {
                btn.disabled = false;
                btn.textContent = 'Send Reset Link';
            }
        });
    }

    const resetForm = document.getElementById('reset-form');
    if (resetForm) {
        resetForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const password = document.getElementById('reset-password').value;
            const confirmPassword = document.getElementById('reset-confirm-password').value;
            if (!evaluatePasswordRules('reset-password', 'reset-rules')) {
                showAlert('Please satisfy all password requirements.', 'error');
                return;
            }
            if (password !== confirmPassword) {
                showAlert('Passwords do not match.', 'error');
                return;
            }
            const btn = resetForm.querySelector('.submit-btn');
            btn.disabled = true;
            try {
                const res = await fetch('/api/reset-password', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        token: document.getElementById('reset-token').value,
                        password,
                        confirm_password: confirmPassword,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    showPanel('login');
                    showAlert(data.message, 'success');
                } else {
                    showAlert(data.message || 'Reset failed.', 'error');
                }
            } catch {
                showAlert('Network error.', 'error');
            } finally {
                btn.disabled = false;
            }
        });
    }

    const supportForm = document.getElementById('support-form');
    if (supportForm) {
        supportForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const btn = supportForm.querySelector('.submit-btn');
            btn.disabled = true;
            try {
                const res = await fetch('/api/support/requests', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        name: document.getElementById('sup-name').value,
                        email: document.getElementById('sup-email').value,
                        category: document.getElementById('sup-category').value,
                        subject: document.getElementById('sup-subject').value,
                        description: document.getElementById('sup-desc').value,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    supportForm.reset();
                    showAlert(data.message, 'success');
                } else {
                    showAlert(data.message || 'Could not submit request.', 'error');
                }
            } catch {
                showAlert('Network error.', 'error');
            } finally {
                btn.disabled = false;
            }
        });
    }

    // Initial SUPER_ADMIN Setup Page handlers
    const setupInitForm = document.getElementById('setup-init-form');
    if (setupInitForm) {
        setupInitForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const password = document.getElementById('setup-password').value;
            const confirmPassword = document.getElementById('setup-confirm').value;
            if (!evaluatePasswordRules('setup-password', 'setup-rules')) {
                showAlert('Please satisfy all password requirements.', 'error');
                return;
            }
            if (password !== confirmPassword) {
                showAlert('Passwords do not match.', 'error');
                return;
            }
            const btn = setupInitForm.querySelector('.submit-btn');
            btn.disabled = true;
            try {
                const res = await fetch('/api/setup/init', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        fullname: document.getElementById('setup-fullname').value,
                        email: document.getElementById('setup-email').value,
                        password,
                        confirm_password: confirmPassword,
                    }),
                });
                const rawText = await res.text();
                let data = {};
                try { data = JSON.parse(rawText); } catch { data = {}; }
                if (res.ok) {
                    document.getElementById('setup-verify-email').value = data.email;
                    setupInitForm.classList.remove('active');
                    document.getElementById('setup-verify-form').classList.add('active');
                    document.getElementById('setup-subtitle').textContent = 'Step 2: Verify Owner Email';
                    if (data.fallback_code) {
                        document.getElementById('setup-verify-code').value = data.fallback_code;
                        showAlert(`${data.message} Code: ${data.fallback_code}`, 'success');
                    } else {
                        showAlert(data.message, 'success');
                    }
                } else {
                    showAlert(data.message || `Setup failed (HTTP ${res.status}).`, 'error');
                }
            } catch (err) {
                showAlert(`Connection error: ${err.message || 'Unable to reach server.'}`, 'error');
            } finally {
                btn.disabled = false;
            }
        });
    }

    const setupVerifyForm = document.getElementById('setup-verify-form');
    if (setupVerifyForm) {
        setupVerifyForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            clearAlert();
            const btn = setupVerifyForm.querySelector('.submit-btn');
            btn.disabled = true;
            try {
                const res = await fetch('/api/verify-email', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        email: document.getElementById('setup-verify-email').value,
                        code: document.getElementById('setup-verify-code').value,
                    }),
                });
                const data = await res.json();
                if (res.ok) {
                    showAlert(data.message, 'success');
                    setTimeout(() => { window.location.href = '/dashboard'; }, 700);
                } else {
                    showAlert(data.message || 'Verification failed.', 'error');
                }
            } catch {
                showAlert('Network error.', 'error');
            } finally {
                btn.disabled = false;
            }
        });
    }
});