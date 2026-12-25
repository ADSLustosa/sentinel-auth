-- Etapa 7a: o login com segundo fator registra a etapa da senha e os códigos errados.
ALTER TYPE "login_outcome" ADD VALUE 'MFA_PENDING';
ALTER TYPE "login_outcome" ADD VALUE 'MFA_FAILED';
