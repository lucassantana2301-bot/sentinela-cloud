output "scan_command" {
  description = "Comando para varrer este ambiente."
  value       = "npm run sentinela -- varrer --projeto ${var.project_id}"
}
