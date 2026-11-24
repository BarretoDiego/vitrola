import DiscotecaCore
import SwiftUI

struct PodcastConnectionView: View {
    @Binding var savedAddress: String
    let suggestedAddress: String?

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var scheme
    @State private var address = ""
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Label("Discoteca no Homelab", systemImage: "antenna.radiowaves.left.and.right")
                .font(.title2.weight(.semibold))
                .accessibilityAddTraits(.isHeader)
            Text("Informe o endereço HTTPS da Discoteca. O catálogo, os podcasts e os downloads de episódios usam esse endereço.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            VStack(alignment: .leading, spacing: 6) {
                Text("Endereço da Discoteca").font(.callout.weight(.semibold))
                TextField("https://seu-servidor.ts.net:8475", text: $address)
                    .textFieldStyle(.roundedBorder)
                    .accessibilityLabel("Endereço da Discoteca")
                    .onChange(of: address) { _, _ in error = nil }
            }
            if let error {
                Label(error, systemImage: "exclamationmark.circle")
                    .font(.callout).foregroundStyle(.secondary)
            }
            HStack {
                if !savedAddress.isEmpty {
                    Button("Restaurar padrão") {
                        savedAddress = ""
                        dismiss()
                    }
                }
                Spacer()
                Button("Cancelar", role: .cancel) { dismiss() }.keyboardShortcut(.cancelAction)
                Button("Salvar", action: save)
                    .buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction)
                    .disabled(address.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .padding(24)
        .frame(width: 452)
        .background(DiscotecaPalette(scheme: scheme).surface)
        .onAppear { address = savedAddress.isEmpty ? suggestedAddress ?? "" : savedAddress }
    }

    private func save() {
        do {
            savedAddress = try PodcastClient(address: address).base.absoluteString
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
    }
}
