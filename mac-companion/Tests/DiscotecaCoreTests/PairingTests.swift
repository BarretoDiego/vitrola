import Testing
@testable import DiscotecaCore

@Test func pairInviteUsesHTTPSAndMatchesTheServerCode() throws {
    let secret = "00112233445566778899aabbccddeeff"
    let nonce = "ffeeddccbbaa99887766554433221100"
    let invite = try PairInvite("https://music.example:8475/parear#v=1&pair=\(secret)&name=Minha+Discoteca")
    let appLink = try PairInvite("discoteca://parear?v=1&pair=\(secret)&name=Minha+Discoteca&server=https%3A%2F%2Fmusic.example%3A8475")
    #expect(invite.origin.absoluteString == "https://music.example:8475")
    #expect(invite.name == "Minha Discoteca")
    #expect(appLink.origin == invite.origin && appLink.secret == invite.secret && appLink.name == invite.name)
    #expect(PairingClient.confirmationCode(secret: invite.secret, nonce: nonce) == "557775")
    #expect(throws: PairingError.self) {
        try PairInvite("http://music.example/parear#v=1&pair=\(secret)")
    }
    #expect(throws: PairingError.self) {
        try PairInvite("discoteca://parear?v=1&pair=\(secret)&server=https%3A%2F%2Fmusic.example%2Fother")
    }
}
