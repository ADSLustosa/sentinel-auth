-- Etapa 6: tentativas barradas pelo rate limit ficam registradas, para o motor
-- de risco distinguir "errou a senha" de "foi barrado".
ALTER TYPE "login_outcome" ADD VALUE 'RATE_LIMITED';
