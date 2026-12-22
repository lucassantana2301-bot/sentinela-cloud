# Ambiente vulnerável de propósito, para o scanner ter o que encontrar.
# As falhas são reais na configuração, mas não expõem nada: as regras de firewall
# apontam para uma tag que nenhuma máquina usa, e o bucket fica vazio.

locals {
  labels     = { uso = "sentinela-demo" }
  unused_tag = "sentinela-demo-sem-uso"
}

resource "google_project_service" "required" {
  for_each = toset([
    "cloudasset.googleapis.com",
    "cloudresourcemanager.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
  ])

  service            = each.value
  disable_on_destroy = false
}

resource "google_compute_network" "demo" {
  name                    = "sentinela-demo"
  auto_create_subnetworks = false
  depends_on              = [google_project_service.required]
}

resource "google_compute_subnetwork" "demo" {
  name          = "sentinela-demo"
  network       = google_compute_network.demo.id
  region        = var.region
  ip_cidr_range = "10.10.0.0/24"
}

# SEN-NET-002: SSH aberto para a internet.
resource "google_compute_firewall" "open_ssh" {
  name          = "sentinela-demo-libera-ssh"
  network       = google_compute_network.demo.id
  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.unused_tag]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

# SEN-NET-001: todo o tráfego liberado.
resource "google_compute_firewall" "open_all" {
  name          = "sentinela-demo-libera-tudo"
  network       = google_compute_network.demo.id
  source_ranges = ["0.0.0.0/0"]
  target_tags   = [local.unused_tag]

  allow {
    protocol = "all"
  }
}

# SEN-NET-003: máquina com IP público. Sem conta de serviço e sem porta aberta.
resource "google_compute_instance" "public" {
  name         = "sentinela-demo-vm"
  machine_type = "e2-micro"
  labels       = local.labels

  boot_disk {
    initialize_params {
      image = "debian-cloud/debian-12"
      size  = 10
    }
  }

  network_interface {
    subnetwork = google_compute_subnetwork.demo.id
    access_config {}
  }

  shielded_instance_config {
    enable_secure_boot = true
  }
}

# SEN-STO-001 e SEN-STO-002: bucket público, vazio.
resource "google_storage_bucket" "public" {
  name                        = "${var.project_id}-sentinela-demo"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "inherited"
  force_destroy               = true
  labels                      = local.labels
}

resource "google_storage_bucket_iam_member" "public" {
  bucket = google_storage_bucket.public.name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}

# SEN-IAM-003: conta de serviço com Editor. Sem chave, ninguém consegue usá-la.
resource "google_service_account" "broad" {
  account_id   = "sentinela-demo"
  display_name = "Sentinela demo (Editor de propósito)"
  depends_on   = [google_project_service.required]
}

resource "google_project_iam_member" "broad" {
  project = var.project_id
  role    = "roles/editor"
  member  = google_service_account.broad.member
}
