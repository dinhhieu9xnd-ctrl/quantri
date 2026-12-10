# Quản trị chung – Gạo · Mây · Borgo

Trang theo dõi truy cập, đặt bàn, đơn Borgo và chặn IP cho 3 web.

## Cấu trúc
- `public/index.html` – giao diện (đăng nhập bằng mật khẩu)
- `api/collect.js` – 3 web gửi lượt xem, khách online, thao tác về đây (không dùng cookie)
- `api/order.js` – máy chủ web Borgo gửi đơn về đây + kiểm tra IP bị chặn
- `api/admin.js` – dữ liệu cho giao diện (cần đăng nhập)
- `api/auth.js` – đăng nhập / đăng xuất
- `api/cron.js` – mỗi ngày xóa dữ liệu quá 12 tháng, xóa IP quá 30 ngày
- `sql/schema.sql` – chạy 1 lần trong Supabase SQL Editor

Đặt bàn Gạo/Mây đọc trực tiếp từ Google Sheets qua Apps Script (file `QuanTri` trong từng dự án Apps Script).

## Biến môi trường (Vercel → Settings → Environment Variables)
| Tên | Ý nghĩa |
|---|---|
| `SUPABASE_URL` | Project URL của Supabase |
| `SUPABASE_SERVICE_KEY` | khóa `service_role` của Supabase (bí mật) |
| `ADMIN_PASSWORD` | mật khẩu đăng nhập trang quản trị |
| `APP_SECRET` | chuỗi ngẫu nhiên dài để ký phiên đăng nhập |
| `QUANTRI_KEY` | khóa dùng chung với Apps Script và web Borgo |

Web Borgo cần thêm biến `QUANTRI_KEY` (cùng giá trị) trong dự án Vercel của Borgo.
