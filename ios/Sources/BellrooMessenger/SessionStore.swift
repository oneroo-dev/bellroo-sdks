// SPDX-License-Identifier: MIT
import Foundation
import Security

/// Where the SDK keeps the session token and the registered push device. The default is the Keychain.
public protocol SessionStore: Sendable {
    func value(for key: String) -> String?
    func set(_ value: String, for key: String)
    func remove(_ key: String)
}

/// Keeps nothing past the life of the process. For tests, and for an app that signs the customer in again at every launch.
public final class MemorySessionStore: SessionStore, @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String: String] = [:]

    public init() {}

    public func value(for key: String) -> String? {
        lock.lock()
        defer { lock.unlock() }
        return values[key]
    }

    public func set(_ value: String, for key: String) {
        lock.lock()
        defer { lock.unlock() }
        values[key] = value
    }

    public func remove(_ key: String) {
        lock.lock()
        defer { lock.unlock() }
        values[key] = nil
    }
}

/// Keychain generic passwords under one service name, available after the first unlock and never copied to another device.
public struct KeychainSessionStore: SessionStore {
    private let service: String

    public init(service: String = "com.bellroo.messenger") {
        self.service = service
    }

    private func query(for key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: key]
    }

    public func value(for key: String) -> String? {
        var lookup = query(for: key)
        lookup[kSecReturnData as String] = true
        lookup[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(lookup as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    public func set(_ value: String, for key: String) {
        remove(key)
        var entry = query(for: key)
        entry[kSecValueData as String] = Data(value.utf8)
        entry[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(entry as CFDictionary, nil)
    }

    public func remove(_ key: String) {
        SecItemDelete(query(for: key) as CFDictionary)
    }
}
