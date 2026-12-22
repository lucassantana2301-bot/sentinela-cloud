variable "project_id" {
  description = "Projeto de teste, criado só para isto. Nunca use um projeto com dados reais."
  type        = string

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{4,28}[a-z0-9]$", var.project_id))
    error_message = "Informe o ID do projeto, não o nome de exibição."
  }
}

variable "confirm_vulnerable" {
  description = "Confirme com true que este projeto pode ficar vulnerável de propósito."
  type        = bool
  default     = false

  validation {
    condition     = var.confirm_vulnerable
    error_message = "Este módulo cria falhas de segurança de propósito. Use -var confirm_vulnerable=true só em projeto de teste."
  }
}

variable "region" {
  description = "Região dos recursos. O nível gratuito do Compute Engine cobre us-central1, us-east1 e us-west1."
  type        = string
  default     = "us-central1"
}

variable "zone" {
  description = "Zona da máquina virtual."
  type        = string
  default     = "us-central1-a"
}
