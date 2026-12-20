# Copilot Instructions — GrafcetStudio

## Mục tiêu
Sinh scaffold C# 12/.NET 10/WPF theo Prism 9 + DryIoc, kiến trúc tổng quát cho nhiều loại thiết bị/PLC.

## Phạm vi sinh code
- Chỉ tạo **class/property/method signature**.
- **Không implement method body**.
- Mỗi namespace một file `.cs`, dùng **file-scoped namespace**.
- Mỗi class có **XML doc 1 dòng** mô tả vai trò.
- Ưu tiên immutable: `property { get; init; }` khi phù hợp.

## Nguyên tắc thiết kế
- Tuân thủ **SRP**: mỗi class 1 trách nhiệm.
- Dependency phải rõ ràng, **constructor injection**; không global/static mutable state.
- Không hardcode hãng PLC hay loại thiết bị.
- Magic string phải đưa vào **constant/enum**.
- Method signature đầy đủ; thêm generic constraint nếu cần.

## Ràng buộc bắt buộc
1. Hành vi thiết bị nằm ở `DeviceTypeConfig.Commands`.
2. `RuntimeResolver.FindCommand()` tra cứu theo **driveSignal name**.
3. `TemplateManager` nhận `IHandlebars` qua constructor.
4. `DeviceLibraryLoader` là static class thuần, không state/DI.
5. Builtin helpers đăng ký trong `TemplateManager.RegisterBuiltinHelpers()`: `pad`, `eq`, `padStart2`.

## Domain/CodeGen/Test contract
- Giữ đúng contract model/enum/interface/method signature theo đặc tả dự án hiện tại.
- Các test class tạo skeleton theo pattern tên: `Should_[ExpectedBehavior]_When_[Condition]`.

## Công nghệ chuẩn
- C# 12, .NET 10, WPF
- Prism 9 + DryIoc
- Handlebars.Net
- Newtonsoft.Json hoặc System.Text.Json
- xUnit + Moq
