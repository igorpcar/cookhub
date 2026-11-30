import './login.css';

import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { authStorage } from '../../services/storage';

export const mountLoginPage: PageMount = (container, ctx) => {
  if (authStorage.getAccessToken()) {
    ctx.navigate('/');
    return;
  }

  document.title = 'Login — CookTube';

  container.innerHTML = `
    <main class="page-center">
      <section class="card login-card stack" aria-labelledby="login-title">
        <header class="login-header">
          <h1 id="login-title" class="login-header__title">
            <img src="/logo.svg" alt="" class="login-header__logo" aria-hidden="true" />
            <span>CookTube</span>
          </h1>
          <p class="text-muted">Entre na sua conta para continuar.</p>
        </header>

        <div id="login-alert" class="alert" role="alert" hidden></div>

        <form id="login-form" class="stack" novalidate>
          <div class="field">
            <label for="login-email" class="field__label">E-mail</label>
            <input
              id="login-email"
              name="email"
              type="email"
              class="field__input"
              autocomplete="email"
              placeholder="seu@email.com"
              required
            />
            <span id="login-email-error" class="field__error" aria-live="polite"></span>
          </div>

          <div class="field">
            <label for="login-password" class="field__label">Senha</label>
            <input
              id="login-password"
              name="password"
              type="password"
              class="field__input"
              autocomplete="current-password"
              placeholder="Sua senha"
              required
            />
            <span id="login-password-error" class="field__error" aria-live="polite"></span>
          </div>

          <button id="login-submit" type="submit" class="btn btn--primary btn--full">
            Entrar
          </button>
        </form>

        <footer class="login-footer text-muted">
          Ainda não tem conta? <a href="/register" id="login-register-link">Criar conta</a>
        </footer>
      </section>
    </main>
  `;

  const form = container.querySelector<HTMLFormElement>('#login-form');
  const emailInput = container.querySelector<HTMLInputElement>('#login-email');
  const passwordInput = container.querySelector<HTMLInputElement>('#login-password');
  const emailError = container.querySelector<HTMLSpanElement>('#login-email-error');
  const passwordError = container.querySelector<HTMLSpanElement>('#login-password-error');
  const alertBox = container.querySelector<HTMLDivElement>('#login-alert');
  const submitButton = container.querySelector<HTMLButtonElement>('#login-submit');
  const registerLink = container.querySelector<HTMLAnchorElement>('#login-register-link');

  if (
    !form ||
    !emailInput ||
    !passwordInput ||
    !emailError ||
    !passwordError ||
    !alertBox ||
    !submitButton ||
    !registerLink
  ) {
    return;
  }

  const clearFeedback = (): void => {
    emailError.textContent = '';
    passwordError.textContent = '';
    alertBox.hidden = true;
    alertBox.textContent = '';
    alertBox.className = 'alert';
  };

  const showAlert = (message: string, variant: 'error' | 'success'): void => {
    alertBox.textContent = message;
    alertBox.className = `alert alert--${variant}`;
    alertBox.hidden = false;
  };

  const setSubmitting = (isSubmitting: boolean): void => {
    submitButton.disabled = isSubmitting;
    submitButton.textContent = isSubmitting ? 'Entrando...' : 'Entrar';
  };

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    clearFeedback();

    const email = emailInput.value.trim();
    const password = passwordInput.value;

    let hasError = false;
    if (!email) {
      emailError.textContent = 'Informe seu e-mail.';
      hasError = true;
    }
    if (!password) {
      passwordError.textContent = 'Informe sua senha.';
      hasError = true;
    }
    if (hasError) {
      return;
    }

    setSubmitting(true);
    try {
      await authService.login({ email, password });
      ctx.navigate('/');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields?.email) emailError.textContent = err.fields.email;
        if (err.fields?.password) passwordError.textContent = err.fields.password;

        if (err.status === 401) {
          showAlert('E-mail ou senha inválidos.', 'error');
        } else if (!err.fields) {
          showAlert(err.message, 'error');
        }
      } else {
        showAlert('Não foi possível conectar ao servidor.', 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterClick = (event: MouseEvent): void => {
    event.preventDefault();
    ctx.navigate('/register');
  };

  form.addEventListener('submit', handleSubmit);
  registerLink.addEventListener('click', handleRegisterClick);

  return () => {
    form.removeEventListener('submit', handleSubmit);
    registerLink.removeEventListener('click', handleRegisterClick);
  };
};
