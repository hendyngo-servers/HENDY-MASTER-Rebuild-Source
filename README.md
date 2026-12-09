# HENDY MASTER — Windows desktop + Render Relay

HENDY MASTER gồm ứng dụng desktop Windows và một Relay riêng trên Render. Relay xác thực HTTP/WebSocket bằng Bearer token; chỉ duy trì metadata thiết bị/Bot đang hoạt động trong bộ nhớ, không lưu tài khoản, mật khẩu, cookie hoặc thông tin Proxy.

## Thành phần

- **Desktop (Electron):** hồ sơ tài khoản lưu cục bộ bằng Electron `safeStorage` (Windows DPAPI), session trình duyệt tách biệt, quản lý Proxy theo hồ sơ và HomeProxy ở chế độ chỉ đọc danh sách/số dư.
- **Device Registry:** xem thiết bị trực tuyến qua Relay.
- **Bot Registry:** đăng ký và xem metadata Bot, không có thao tác hàng loạt hoặc lệnh điều khiển Bot.
- **Remote control:** WSS có Bearer token, lệnh theo allowlist và định tuyến đúng thiết bị; máy nhận phải bật quyền điều khiển và cho phép origin trước khi điều hướng/mở website.

Không có AI Manager, AI command parser, API `/api/ai/*`, tự động đăng nhập, CAPTCHA, đồng bộ mật khẩu, mua Proxy hoặc nạp ví.

## Yêu cầu

- Node.js 24 trở lên.
- Windows 10/11 x64 để chạy ứng dụng desktop.
- Render Web Service cho Relay.

## Chạy và kiểm tra cục bộ

```powershell
npm install
npm run check
npm test
npm start
```

Khởi động Relay với token ngẫu nhiên tối thiểu 32 ký tự:

```powershell
$bytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$env:HENDY_RELAY_TOKEN = [Convert]::ToBase64String($bytes)
$rng.Dispose()
$env:PORT = "8787"
npm run start:relay
```

Không công khai listener WebSocket thuần `ws://`; desktop production phải kết nối TLS `wss://`.

## Render

`render.yaml` tạo một Web Service mới tên `hendy-master-relay` tại Singapore trên Free plan. `HENDY_RELAY_TOKEN` được Render tự sinh và không nằm trong Git. Health check là `GET /health`; WebSocket sử dụng `/relay`. Blueprint tạo resource mới, không adopt hoặc sửa các dịch vụ HENDY production khác. Free plan có thể ngủ khi không hoạt động nên phù hợp smoke test, không đảm bảo kết nối 24/7.

Sau khi Blueprint được duyệt và deploy thành công, lấy token từ Environment của service và nhập vào mục Điều khiển tập trung trên từng desktop. Token phải là Bearer token 32–4096 ký tự hợp lệ; desktop và Relay cùng kiểm tra định dạng trước khi kết nối. Không gửi token trong issue/chat hoặc commit.

## API Relay

- `GET /health` — công khai, chỉ trả trạng thái tổng quát.
- `GET /api/slaves` — Bearer bắt buộc; danh sách thiết bị online.
- `GET /api/bots` — Bearer bắt buộc; metadata Bot.
- `GET /api/bots/export.csv` — Bearer bắt buộc; CSV metadata Bot.
- `POST /api/bots/register` — Bearer bắt buộc; đăng ký metadata Bot.
- WebSocket `/relay` — Bearer bắt buộc trên HTTP Upgrade.

Các route `/api/ai/*` đã bị loại bỏ và trả về HTTP 404.

## Windows build và ký số

```powershell
npm install
npm run build:win
```

Cấu hình `electron-builder` yêu cầu ký số (`forceCodeSigning: true`). Quy trình build chỉ chạy sau khi CI, Render health và WebSocket xác thực đã đạt. Ký số cần chứng thư PFX/P12 hợp lệ cùng mật khẩu; lưu chúng trong GitHub Actions Secrets `WIN_CSC_LINK` và `WIN_CSC_KEY_PASSWORD`. Không đưa chứng thư hoặc mật khẩu vào source.

## CI và phát hành Windows

GitHub Actions quét cú pháp JavaScript đệ quy trong `src/`, `relay/`, `scripts/` và `tests/`, kiểm tra không tái xuất hiện AI Manager trong runtime UI/API/IPC, rồi chạy toàn bộ bài test Node.js.

Workflow phát hành Windows chỉ chấp nhận `workflow_dispatch` từ `main`: xác minh HTTPS health, xác minh WSS từ chối token thiếu/sai và chấp nhận Bearer token thật trước khi bắt đầu build Windows. Sau build, mọi EXE phải có Authenticode status `Valid`; workflow tạo SHA-256 checksum và lưu EXE/checksum thành artifact 14 ngày. Workflow này không thể hoàn tất nếu thiếu ba GitHub Actions Secrets đã nêu trong `docs/WINDOWS_RELEASE_SETUP.md`.
