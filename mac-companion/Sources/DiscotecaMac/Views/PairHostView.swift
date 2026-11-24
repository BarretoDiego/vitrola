import AppKit
import CoreImage.CIFilterBuiltins
import DiscotecaCore
import SwiftUI

struct PairHostView: View {
    private static let qrContext = CIContext()
    let pairing: PairHostService
    let configuration: ServerConfiguration
    let connection: LibraryConnection?
    let connectLocal: () -> Void

    @AppStorage("discoteca.pairingOrigin") private var origin = ""
    @State private var advanced = false
    @State private var loading = false
    @State private var invitation: PairHostService.Invite?
    @State private var requests: [PairHostService.Pending] = []
    @State private var devices: [PairHostService.Device] = []
    @State private var revoke: PairHostService.Device?
    @State private var error: String?
    @State private var copied = false

    private var localConnection: LibraryConnection? {
        guard let connection, connection.server == configuration.localURL, connection.paired != true else { return nil }
        return connection
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            Label("Parear outro aparelho", systemImage: "qrcode")
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
            Text("Leia o QR no outro aparelho. Compare os seis dígitos antes de aprovar.")
                .foregroundStyle(.secondary).font(.callout)
            if pairing.running || localConnection != nil {
                Button(loading ? "Preparando…" : invitation == nil ? "Gerar convite" : "Gerar outro convite") {
                    Task { await generate() }
                }
                .buttonStyle(.borderedProminent)
                .disabled(loading)
            } else {
                Button("Conectar este Mac à biblioteca local", action: connectLocal)
            }

            if let invitation {
                HStack(alignment: .center, spacing: 16) {
                    qr(invitation.url)
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Aguardando aparelho").font(.headline)
                        Text("O convite vale por dez minutos e só pode aprovar um aparelho.")
                            .foregroundStyle(.secondary).font(.callout)
                        Button(copied ? "Copiado" : "Copiar convite") {
                            copy(invitation.url)
                            copied = true
                        }
                    }
                }
            }

            ForEach(requests) { item in
                HStack {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(item.device).font(.headline)
                        Text(item.code.prefix(3) + " " + item.code.suffix(3)).monospacedDigit().font(.headline)
                    }
                    Spacer()
                    Button("Recusar", role: .cancel) { Task { await decide(item, approve: false) } }
                    Button("Aprovar") { Task { await decide(item, approve: true) } }
                        .buttonStyle(.borderedProminent)
                }
                .disabled(loading)
            }

            if !devices.isEmpty {
                Divider()
                Text("Aparelhos pareados").font(.headline)
                ForEach(devices) { device in
                    HStack {
                        Text(device.name)
                        Spacer()
                        Button("Revogar", role: .destructive) { revoke = device }
                    }
                    .disabled(loading)
                }
            }

            DisclosureGroup("Avançado", isExpanded: $advanced) {
                VStack(alignment: .leading, spacing: 9) {
                    TextField("Endereço HTTPS do pareamento", text: $origin)
                        .textFieldStyle(.roundedBorder)
                    Text("Com o Tailscale ativo, publique a porta do pareamento na sua rede privada.")
                        .foregroundStyle(.secondary)
                    HStack {
                        Text(PairHostService.publishCommand).monospaced().textSelection(.enabled)
                        Spacer()
                        Button("Copiar comando") { copy(PairHostService.publishCommand) }
                    }
                }
                .font(.callout)
                .padding(.top, 8)
            }
            if let error = error ?? pairing.restoreError {
                Label(error, systemImage: "info.circle").font(.callout).foregroundStyle(.secondary)
            }
        }
        .task(id: pairing.running) {
            guard pairing.running else {
                requests = []
                devices = []
                invitation = nil
                return
            }
            devices = (try? await pairing.devices()) ?? []
            while !Task.isCancelled {
                if let invitation, invitation.expiresAt <= Int(Date().timeIntervalSince1970) {
                    self.invitation = nil
                    requests = []
                }
                if invitation != nil, !loading, let live = try? await pairing.requests(), !Task.isCancelled { requests = live }
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
            }
        }
        .alert("Revogar acesso?", isPresented: Binding(get: { revoke != nil }, set: { if !$0 { revoke = nil } }),
               presenting: revoke) { device in
            Button("Cancelar", role: .cancel) {}
            Button("Revogar", role: .destructive) { Task { await revokeDevice(device) } }
        } message: { device in
            Text("“\(device.name)” deixará de acessar esta biblioteca.")
        }
    }

    private func generate() async {
        guard !loading else { return }
        loading = true
        error = nil
        copied = false
        defer { loading = false }
        do {
            if !pairing.running, let localConnection {
                try pairing.start(configuration: configuration, connection: localConnection)
            }
            if origin.isEmpty { origin = await PairHostService.tailscaleOrigin() ?? "" }
            guard !origin.isEmpty else { throw PairingError.server("Ative o Tailscale ou informe o endereço HTTPS em Avançado.") }
            invitation = try await pairing.invite(origin: origin.trimmingCharacters(in: .whitespacesAndNewlines))
            requests = try await pairing.requests()
        } catch {
            self.error = error.localizedDescription
            advanced = true
        }
    }

    private func decide(_ item: PairHostService.Pending, approve: Bool) async {
        loading = true
        defer { loading = false }
        do {
            try await pairing.decide(id: item.id, approve: approve)
            if approve { invitation = nil }
            requests = invitation == nil ? [] : try await pairing.requests()
            devices = try await pairing.devices()
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func revokeDevice(_ device: PairHostService.Device) async {
        loading = true
        defer { loading = false }
        do {
            try await pairing.revoke(id: device.id)
            devices = try await pairing.devices()
            error = nil
        } catch { self.error = error.localizedDescription }
    }

    private func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    @ViewBuilder
    private func qr(_ link: String) -> some View {
        let filter = CIFilter.qrCodeGenerator()
        let _ = filter.message = Data(link.utf8)
        if let raw = filter.outputImage, let image = Self.qrContext.createCGImage(raw, from: raw.extent) {
            Image(decorative: image, scale: 1, orientation: .up)
                .interpolation(.none).resizable().scaledToFit()
                .frame(width: 144, height: 144).padding(10)
                .background(.white, in: RoundedRectangle(cornerRadius: 8))
                .accessibilityLabel("QR do convite de pareamento")
        }
    }
}
