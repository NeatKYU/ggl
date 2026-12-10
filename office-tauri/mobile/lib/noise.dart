// Noise IK 거는 쪽 (폰). 맥의 연결 다리(src-tauri/src/mobile.rs, snow)와 같은 Noise_IK_25519_ChaChaPoly_SHA256.
// 맥 공개 열쇠는 QR로 받아서 안다(IK의 K). 폰 열쇠는 첫 메시지에 암호화해서 보낸다(IK의 I).
//
//   -> e, es, s, ss   (내용: 폰 이름, 처음 등록이면 QR의 코드)
//   <- e, ee, se      (내용: 들였는지, 맥 이름)
//
// 그 뒤로는 메시지마다 ChaCha20-Poly1305 (번호를 하나씩 올린다). 규격: https://noiseprotocol.org/noise.html
import 'dart:convert';
import 'dart:typed_data';

import 'package:cryptography/cryptography.dart';

const noiseName = 'Noise_IK_25519_ChaChaPoly_SHA256';
final prologue = utf8.encode('skein-mobile/1');

final _x25519 = X25519();
final _aead = Chacha20.poly1305Aead();
final _sha = Sha256();
final _hmac = Hmac.sha256();

/// 한 방향 암호 (열쇠 + 메시지 번호)
class NoiseCipher {
  SecretKey? key;
  int n = 0;
  NoiseCipher([this.key]);

  /// 번호: 앞 4바이트 0 + 8바이트 리틀 엔디언
  List<int> _nonce() {
    final b = ByteData(12);
    b.setUint32(4, n & 0xffffffff, Endian.little);
    b.setUint32(8, (n >> 32) & 0xffffffff, Endian.little);
    return b.buffer.asUint8List();
  }

  Future<Uint8List> encrypt(List<int> ad, List<int> plain) async {
    final box = await _aead.encrypt(plain, secretKey: key!, nonce: _nonce(), aad: ad);
    n++;
    return Uint8List.fromList([...box.cipherText, ...box.mac.bytes]);
  }

  Future<Uint8List> decrypt(List<int> ad, List<int> data) async {
    if (data.length < 16) throw const FormatException('메시지가 너무 짧아요');
    final box = SecretBox(data.sublist(0, data.length - 16), nonce: _nonce(), mac: Mac(data.sublist(data.length - 16)));
    final out = await _aead.decrypt(box, secretKey: key!, aad: ad);
    n++;
    return Uint8List.fromList(out);
  }
}

class _Symmetric {
  // 이름이 딱 32바이트라 그대로. ck는 처음 h (late로 두면 처음 쓸 때의 h가 들어가서 맥과 어긋났다)
  List<int> h = utf8.encode(noiseName);
  List<int> ck = utf8.encode(noiseName);
  final cs = NoiseCipher();

  Future<void> mixHash(List<int> data) async => h = (await _sha.hash([...h, ...data])).bytes;

  Future<List<List<int>>> _hkdf(List<int> ikm) async {
    final temp = (await _hmac.calculateMac(ikm, secretKey: SecretKey(ck))).bytes;
    final o1 = (await _hmac.calculateMac([1], secretKey: SecretKey(temp))).bytes;
    final o2 = (await _hmac.calculateMac([...o1, 2], secretKey: SecretKey(temp))).bytes;
    return [o1, o2];
  }

  Future<void> mixKey(List<int> ikm) async {
    final o = await _hkdf(ikm);
    ck = o[0];
    cs.key = SecretKey(o[1]);
    cs.n = 0;
  }

  Future<List<int>> encryptAndHash(List<int> p) async {
    final c = cs.key == null ? p : await cs.encrypt(h, p);
    await mixHash(c);
    return c;
  }

  Future<List<int>> decryptAndHash(List<int> c) async {
    final p = cs.key == null ? c : await cs.decrypt(h, c);
    await mixHash(c);
    return p;
  }

  Future<(NoiseCipher, NoiseCipher)> split() async {
    final o = await _hkdf(const []);
    return (NoiseCipher(SecretKey(o[0])), NoiseCipher(SecretKey(o[1])));
  }
}

Future<List<int>> _dh(SimpleKeyPair me, List<int> them) async {
  final k = await _x25519.sharedSecretKey(
    keyPair: me,
    remotePublicKey: SimplePublicKey(them, type: KeyPairType.x25519),
  );
  return k.extractBytes();
}

/// 폰이 거는 Noise IK 악수. `first`로 첫 메시지를 만들고, 맥의 답을 `second`에 넣으면 주고받을 암호가 나온다.
class Handshake {
  Handshake(this.me, this.mac);

  /// 폰 열쇠
  final SimpleKeyPair me;

  /// 맥 공개 열쇠 (QR)
  final List<int> mac;
  final _s = _Symmetric();
  late SimpleKeyPair _e;

  Future<Uint8List> first(List<int> payload) async {
    await _s.mixHash(prologue);
    await _s.mixHash(mac);
    _e = await _x25519.newKeyPair();
    final e = (await _e.extractPublicKey()).bytes;
    await _s.mixHash(e);
    await _s.mixKey(await _dh(_e, mac)); // es
    final s = await _s.encryptAndHash((await me.extractPublicKey()).bytes);
    await _s.mixKey(await _dh(me, mac)); // ss
    final p = await _s.encryptAndHash(payload);
    return Uint8List.fromList([...e, ...s, ...p]);
  }

  /// 맥의 답 → (내용, 보낼 암호, 받을 암호)
  Future<(List<int>, NoiseCipher, NoiseCipher)> second(List<int> msg) async {
    if (msg.length < 48) throw const FormatException('맥의 답이 너무 짧아요');
    final re = msg.sublist(0, 32);
    await _s.mixHash(re);
    await _s.mixKey(await _dh(_e, re)); // ee
    await _s.mixKey(await _dh(me, re)); // se
    final p = await _s.decryptAndHash(msg.sublist(32));
    final (send, recv) = await _s.split();
    return (p, send, recv);
  }
}

String hex(List<int> b) => b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();

List<int> unhex(String s) {
  if (s.length.isOdd) throw const FormatException('16진수가 아니에요');
  return [for (var i = 0; i < s.length; i += 2) int.parse(s.substring(i, i + 2), radix: 16)];
}
