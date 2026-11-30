import './register.css';

import type { PageMount } from '../../router/router';
import { ApiError } from '../../services/api';
import { authService } from '../../services/auth.service';
import { authStorage } from '../../services/storage';

export const mountRegisterPage: PageMount = (container, ctx) => {
  if (authStorage.getAccessToken()) {
    ctx.navigate('/');
    return;
  }

  document.title = 'Criar conta — CookTube';

  container.innerHTML = `
    <main class="page-center">
      <section class="card register-card stack" aria-labelledby="register-title">
        <header class="register-header">
          <h1 id="register-title" class="register-header__title">
            <img src="/logo.svg" alt="" class="register-header__logo" aria-hidden="true" />
            <span>Criar conta</span>
          </h1>
          <p class="text-muted">Preencha seus dados para começar no CookTube.</p>
        </header>

        <div id="register-alert" class="alert" role="alert" hidden></div>

        <form id="register-form" class="stack" novalidate>
          <div class="field">
            <label for="register-name" class="field__label">Nome</label>
            <input
              id="register-name"
              name="name"
              type="text"
              class="field__input"
              autocomplete="name"
              placeholder="Seu nome"
              required
            />
            <span id="register-name-error" class="field__error" aria-live="polite"></span>
          </div>

          <div class="field">
            <label for="register-email" class="field__label">E-mail</label>
            <input
              id="register-email"
              name="email"
              type="email"
              class="field__input"
              autocomplete="email"
              placeholder="seu@email.com"
              required
            />
            <span id="register-email-error" class="field__error" aria-live="polite"></span>
          </div>

          <div class="field">
            <label for="register-password" class="field__label">Senha</label>
            <input
              id="register-password"
              name="password"
              type="password"
              class="field__input"
              autocomplete="new-password"
              placeholder="Mínimo de 8 caracteres"
              required
            />
            <span id="register-password-error" class="field__error" aria-live="polite"></span>
          </div>

          <div class="field">
            <label for="register-confirm-password" class="field__label">Confirmar senha</label>
            <input
              id="register-confirm-password"
              name="confirmPassword"
              type="password"
              class="field__input"
              autocomplete="new-password"
              placeholder="Repita sua senha"
              required
            />
            <span id="register-confirm-password-error" class="field__error" aria-live="polite"></span>
          </div>

          <button id="register-submit" type="submit" class="btn btn--primary btn--full">
            Criar conta
          </button>
        </form>

        <footer class="register-footer text-muted">
          Já tem uma conta? <a href="/login" id="register-login-link">Entrar</a>
        </footer>
      </section>
    </main>
  `;

  const form = container.querySelector<HTMLFormElement>('#register-form');
  const nameInput = container.querySelector<HTMLInputElement>('#register-name');
  const emailInput = container.querySelector<HTMLInputElement>('#register-email');
  const passwordInput = container.querySelector<HTMLInputElement>('#register-password');
  const confirmPasswordInput = container.querySelector<HTMLInputElement>('#register-confirm-password');
  const nameError = container.querySelector<HTMLSpanElement>('#register-name-error');
  const emailError = container.querySelector<HTMLSpanElement>('#register-email-error');
  const passwordError = container.querySelector<HTMLSpanElement>('#register-password-error');
  const confirmPasswordError = container.querySelector<HTMLSpanElement>('#register-confirm-password-error');
  const alertBox = container.querySelector<HTMLDivElement>('#register-alert');
  const submitButton = container.querySelector<HTMLButtonElement>('#register-submit');
  const loginLink = container.querySelector<HTMLAnchorElement>('#register-login-link');

  if (
    !form ||
    !nameInput ||
    !emailInput ||
    !passwordInput ||
    !confirmPasswordInput ||
    !nameError ||
    !emailError ||
    !passwordError ||
    !confirmPasswordError ||
    !alertBox ||
    !submitButton ||
    !loginLink
  ) {
    return;
  }

  const clearFeedback = (): void => {
    nameError.textContent = '';
    emailError.textContent = '';
    passwordError.textContent = '';
    confirmPasswordError.textContent = '';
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
    submitButton.textContent = isSubmitting ? 'Criando conta...' : 'Criar conta';
  };

  const handleSubmit = async (event: SubmitEvent): Promise<void> => {
    event.preventDefault();
    clearFeedback();

    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = passwordInput.value;
    const confirmPassword = confirmPasswordInput.value;

    let hasError = false;
    if (name.length < 2) {
      nameError.textContent = 'Informe um nome com pelo menos 2 caracteres.';
      hasError = true;
    }
    if (!email) {
      emailError.textContent = 'Informe seu e-mail.';
      hasError = true;
    }
    if (password.length < 8) {
      passwordError.textContent = 'A senha deve ter pelo menos 8 caracteres.';
      hasError = true;
    }
    if (password !== confirmPassword) {
      confirmPasswordError.textContent = 'As senhas não coincidem.';
      hasError = true;
    }
    if (hasError) {
      return;
    }

    setSubmitting(true);
    try {
      await authService.register({ name, email, password });
      ctx.navigate('/');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.fields?.name) nameError.textContent = err.fields.name;
        if (err.fields?.email) emailError.textContent = err.fields.email;
        if (err.fields?.password) passwordError.textContent = err.fields.password;

        if (err.status === 409) {
          showAlert('Este e-mail já está cadastrado.', 'error');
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

  const handleLoginClick = (event: MouseEvent): void => {
    event.preventDefault();
    ctx.navigate('/login');
  };

  form.addEventListener('submit', handleSubmit);
  loginLink.addEventListener('click', handleLoginClick);

  return () => {
    form.removeEventListener('submit', handleSubmit);
    loginLink.removeEventListener('click', handleLoginClick);
  };
};
